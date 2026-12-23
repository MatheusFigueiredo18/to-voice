// Autoteste do dicionário: node --no-warnings scripts/check-text.mts
import assert from 'node:assert/strict'
import type { DictionaryEntry } from '../src/shared/types.ts'
import { applyReplacements, soundKey, stripPromptLeak, whisperPrompt } from '../src/main/textProcessing.ts'

const dict: DictionaryEntry[] = [
  { id: '1', phrase: 'Spoke' },
  { id: '2', phrase: 'SPK - TIME' },
  { id: '3', phrase: 'WhatsApp', replaceFrom: 'zap' }
]
const fix = (text: string): string => applyReplacements(text, dict)

// como o Whisper escreveu nos ditados reais
assert.equal(fix('Abre o Spock agora'), 'Abre o Spoke agora')
assert.equal(fix('SPOK, SPOK.'), 'Spoke, Spoke.', 'mantém a pontuação')
assert.equal(fix('Spok'), 'Spoke', 'ditado de uma palavra também corrige')
assert.equal(fix('no espoque'), 'no Spoke', 'prefixo "es" do português')
assert.equal(fix('spoke'), 'Spoke', 'grafia exata do dicionário')

// palavras parecidas que não podem mudar
for (const word of ['speak', 'spike', 'Kingspec', 'espaço', 'esporte', 'pokémon', 'spot', 'spa']) {
  assert.equal(fix(word), word, word)
}
assert.equal(fix('Falei com o pessoal'), 'Falei com o pessoal')

// termos com várias palavras não entram na comparação por som
assert.equal(fix('o time chegou'), 'o time chegou')

// substituição explícita continua valendo
assert.equal(fix('me chama no zap'), 'me chama no WhatsApp')

// várias variantes num mesmo termo + não sobrescrever outro termo exato
const multi: DictionaryEntry[] = [
  { id: '1', phrase: 'Spoke', variants: ['spot', 'pouquinho', 'Spock Team'] },
  { id: '2', phrase: 'Spock' }
]
assert.equal(applyReplacements('no spot e no pouquinho do Spock Team', multi), 'no Spoke e no Spoke do Spoke')
assert.equal(applyReplacements('spoke e spock', multi), 'Spoke e Spock', 'preserva termos exatos com mesmo soundKey')

assert.equal(soundKey('Spock'), soundKey('Spoke'))
assert.notEqual(soundKey('speak'), soundKey('Spoke'))

// vazamento do prompt do Whisper no fim do texto ("To V" vindo de "To Voice")
const promptDict: DictionaryEntry[] = [
  { id: '1', phrase: 'To Voice' },
  { id: '2', phrase: 'Spoke' },
  { id: '3', phrase: 'São Paulo Futebol' }
]
assert.equal(whisperPrompt(promptDict), 'To Voice, Spoke, São Paulo Futebol.')
assert.equal(stripPromptLeak('E Clientes, você colocaria também To V', promptDict), 'E Clientes, você colocaria também')
assert.equal(stripPromptLeak('em cima de configurações To V To V', promptDict), 'em cima de configurações')
assert.equal(stripPromptLeak('gerenciar os espaços, To V To V', promptDict), 'gerenciar os espaços')
assert.equal(stripPromptLeak('aparecem essas opções aqui, ó. To V', promptDict), 'aparecem essas opções aqui, ó.')
assert.equal(stripPromptLeak('To V', promptDict), '')
assert.equal(stripPromptLeak('Abre o To Voice.', promptDict), 'Abre o To Voice.', 'termo completo não é removido')
assert.equal(stripPromptLeak('Eu vou para São Paulo', promptDict), 'Eu vou para São Paulo', 'palavras completas não são removidas')
assert.equal(stripPromptLeak('Tudo certo. To Voice, Spoke, São Paulo Futebol.', promptDict), 'Tudo certo.')

console.log('text: ok')
