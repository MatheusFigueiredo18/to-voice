// Autoteste do aprendizado de correções: node --no-warnings scripts/check-corrections.mts
import assert from 'node:assert/strict'
import type { DictionaryEntry, LearnedCorrection } from '../src/shared/types.ts'
import {
  anchorPaste,
  editedRegion,
  findCorrections,
  learnCorrection,
  soundsAlike
} from '../src/main/corrections.ts'
import { CorrectionWatcher, type FieldSnapshot } from '../src/main/correctionWatcher.ts'
import { applyReplacements, entryVariants } from '../src/main/textProcessing.ts'

// ---------------------------------------------------------------- achar o trecho colado
const pasted = 'Repassa para o Spock da SMS.'
{
  const a = anchorPaste('Oi pessoal, Repassa para o Spock da SMS. ', pasted)
  assert.deepEqual(a, { before: 'Oi pessoal, ', after: ' ' })
  assert.equal(anchorPaste('outro texto', pasted), null, 'sem o trecho, nada a observar')
  assert.ok(anchorPaste('Repassa\u00a0para o Spock da SMS.\r\n', pasted), 'NBSP e \\r\\n do campo')

  assert.equal(editedRegion('Oi pessoal, Repassa para o Spoke da SMS. ', a!), 'Repassa para o Spoke da SMS.')
  assert.equal(
    editedRegion('Oi pessoal, Repassa para o Spoke da SMS. E mais uma coisa', a!),
    'Repassa para o Spoke da SMS. E mais uma coisa',
    'continuar digitando depois do ditado'
  )
  assert.equal(editedRegion('', a!), null, 'mensagem enviada: campo vazio')
  assert.equal(editedRegion('Tchau', a!), null, 'outro campo')

  const mid = anchorPaste('Antes Repassa para o Spock da SMS. depois', pasted)!
  assert.equal(editedRegion('Antes Repassa para o Spoke da SMS. depois', mid), 'Repassa para o Spoke da SMS.')
  assert.equal(editedRegion('Antes Repassa para o Spoke da SMS. mudou', mid), null, 'texto de depois mudou')
}

// ---------------------------------------------------------------- o que conta como correção
const fc = (a: string, b: string): LearnedCorrection[] => findCorrections(a, b)
assert.deepEqual(fc(pasted, 'Repassa para o Spoke da SMS.'), [{ from: 'Spock', to: 'Spoke' }])
assert.deepEqual(fc('Spock', 'Spoke'), [{ from: 'Spock', to: 'Spoke' }], 'ditado de uma só palavra')
assert.deepEqual(fc('Spock Team', 'Spoke'), [{ from: 'Spock Team', to: 'Spoke' }], 'ditado curto de duas palavras')
assert.deepEqual(fc('Manda o código Pix', 'Manda o código PIX'), [{ from: 'Pix', to: 'PIX' }], 'sigla em caixa alta')
assert.deepEqual(fc('Manda no spot operacional', 'Manda no Spoke operacional'), [{ from: 'spot', to: 'Spoke' }])
assert.deepEqual(fc('Fala com o Matheus Felipe', 'Fala com o Mateus Felipe'), [{ from: 'Matheus', to: 'Mateus' }])
assert.deepEqual(fc('Abre o cube Nets agora', 'Abre o Kubernetes agora'), [{ from: 'cube Nets', to: 'Kubernetes' }], 'duas palavras viram uma')
assert.deepEqual(fc('Usa o GNC RM ali', 'Usa o GNCRM ali.'), [{ from: 'GNC RM', to: 'GNCRM' }], 'pontuação não atrapalha')

assert.deepEqual(fc('Eu quero que você faça isso', 'Eu gostaria que você faça isso'), [], 'outra palavra escolhida não é erro de reconhecimento')
assert.deepEqual(fc('mandei o arquivo', 'Mandei o arquivo'), [], 'só maiúscula')
assert.deepEqual(fc('vai lá e faz', 'vai la e faz'), [], 'palavra comum')
assert.deepEqual(fc('Repassa para o Spock agora', 'Repassa para o Spo'), [], 'ainda digitando a palavra')
assert.deepEqual(fc(pasted, 'Repassa para o Spock da SMS. Valeu, até amanhã'), [], 'só acrescentou texto')
assert.deepEqual(fc(pasted, 'Bom dia, tudo certo por aí?'), [], 'campo reescrito')
assert.deepEqual(fc('A reunião é amanhã cedo com o time', 'A reunião foi cancelada'), [], 'frase reescrita')
assert.deepEqual(fc(pasted, 'Repassa para o da SMS.'), [], 'só apagou')

assert.ok(soundsAlike('Spock', 'Spoke'))
assert.ok(soundsAlike('espoque', 'Spoke'))
assert.ok(!soundsAlike('quero', 'gostaria'))

// ---------------------------------------------------------------- levar ao dicionário
let n = 0
const make = (e: Omit<DictionaryEntry, 'id'>): DictionaryEntry => ({ ...e, id: `id${++n}` })
{
  const dict: DictionaryEntry[] = []
  const r1 = learnCorrection(dict, { from: 'Spock', to: 'Spoke' }, make)
  assert.equal(r1.kind, 'added')
  assert.deepEqual(dict, [{ id: 'id1', phrase: 'Spoke', variants: ['Spock'], source: 'auto' }])

  assert.equal(learnCorrection(dict, { from: 'SPOC', to: 'Spoke' }, make).kind, 'variant')
  assert.deepEqual(dict[0].variants, ['Spock', 'SPOC'])
  assert.deepEqual(learnCorrection(dict, { from: 'spock', to: 'Spoke' }, make), { kind: 'none', entry: dict[0] })

  // o dicionário trocou "spot" por "Spoke", mas aqui era "spot" mesmo
  learnCorrection(dict, { from: 'spot', to: 'Spoke' }, make)
  assert.equal(learnCorrection(dict, { from: 'Spoke', to: 'spot' }, make).kind, 'unlearned')
  assert.deepEqual(dict[0].variants, ['Spock', 'SPOC'])
  assert.equal(dict.length, 1)

  // variante que muda de dono
  learnCorrection(dict, { from: 'Spock', to: 'Spok' }, make)
  assert.deepEqual(dict.find((d) => d.phrase === 'Spoke')?.variants, ['SPOC'])
  assert.deepEqual(dict.find((d) => d.phrase === 'Spok')?.variants, ['Spock'])

  const reassigned = learnCorrection(dict, { from: 'Spock', to: 'Spoke' }, make)
  assert.equal(reassigned.kind, 'variant')
  assert.deepEqual(dict.find((d) => d.phrase === 'Spoke')?.variants, ['SPOC', 'Spock'])
  assert.deepEqual(dict.find((d) => d.phrase === 'Spok')?.variants, [])
}

// ---------------------------------------------------------------- dicionário com variantes
{
  const dict: DictionaryEntry[] = [
    { id: '1', phrase: 'Spoke', variants: ['spot', 'Spock Team'] },
    { id: '2', phrase: 'WhatsApp', replaceFrom: 'zap' } // formato antigo continua valendo
  ]
  assert.equal(applyReplacements('no spot operacional', dict), 'no Spoke operacional')
  assert.equal(applyReplacements('fala com o Spock Team', dict), 'fala com o Spoke', 'variante longa primeiro')
  assert.equal(applyReplacements('me chama no zap', dict), 'me chama no WhatsApp')
  assert.equal(applyReplacements('manda por Pix', [{ id: '3', phrase: 'PIX', variants: ['Pix'] }]), 'manda por PIX')
  assert.deepEqual(entryVariants({ id: '3', phrase: 'X', variants: ['a', 'A', ' '], replaceFrom: 'b' }), ['A', 'b'])
}

// ---------------------------------------------------------------- observador no tempo
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function scenario(
  steps: (field: { text: string; window: string }, w: CorrectionWatcher) => Promise<void>
): Promise<LearnedCorrection[]> {
  const field = { text: '', window: 'w1' }
  const learned: LearnedCorrection[] = []
  const w = new CorrectionWatcher({
    read: async (): Promise<FieldSnapshot | null> => ({ ...field }),
    onLearn: (c) => learned.push(...c),
    baselineDelayMs: 5,
    readDelayMs: 5,
    idleMs: 60,
    maxMs: 2000
  })
  await steps(field, w)
  return learned
}

// corrige e para de digitar
assert.deepEqual(
  await scenario(async (f, w) => {
    f.text = 'Oi, ' + pasted + ' '
    w.start(pasted)
    await sleep(20)
    f.text = 'Oi, Repassa para o Spoke da SMS. '
    w.keyActivity()
    await sleep(120)
    assert.equal(w.active, false, 'acaba sozinho sem teclas')
  }),
  [{ from: 'Spock', to: 'Spoke' }]
)

// corrige e envia: o campo esvazia, vale a leitura de antes do Enter
assert.deepEqual(
  await scenario(async (f, w) => {
    f.text = pasted
    w.start(pasted)
    await sleep(20)
    f.text = 'Repassa para o Spoke da SMS.'
    w.keyActivity()
    await sleep(20)
    f.text = ''
    w.keyActivity()
    await sleep(20)
    assert.equal(w.active, false, 'campo vazio encerra')
  }),
  [{ from: 'Spock', to: 'Spoke' }]
)

// trocou de janela antes de terminar: aprende o que já tinha visto
assert.deepEqual(
  await scenario(async (f, w) => {
    f.text = pasted
    w.start(pasted)
    await sleep(20)
    f.text = 'Repassa para o Spoke da SMS.'
    w.keyActivity()
    await sleep(20)
    f.window = 'w2'
    f.text = 'qualquer coisa'
    w.keyActivity()
    await sleep(20)
    assert.equal(w.active, false)
  }),
  [{ from: 'Spock', to: 'Spoke' }]
)

// campo ilegível: nada
assert.deepEqual(
  await scenario(async (f, w) => {
    f.text = ''
    w.start(pasted)
    await sleep(60)
    assert.equal(w.active, false, 'desiste sem o trecho colado')
  }),
  []
)

// novo ditado encerra o anterior com o que ele viu
assert.deepEqual(
  await scenario(async (f, w) => {
    f.text = pasted
    w.start(pasted)
    await sleep(20)
    f.text = 'Repassa para o Spoke da SMS.'
    w.keyActivity()
    await sleep(20)
    w.start('Outro ditado')
    w.finish()
  }),
  [{ from: 'Spock', to: 'Spoke' }]
)

console.log('corrections: ok')
process.exit(0)
