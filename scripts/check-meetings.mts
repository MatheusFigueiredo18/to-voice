// Autoteste da lógica de reuniões: node --no-warnings scripts/check-meetings.mts
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { analyzeTranscript, parseMeetingAnalysis } from '../src/main/meetingAnalysis.ts'
import { meetingReportHtml, meetingReportText } from '../src/main/meetingReport.ts'
import { MeetingStore } from '../src/main/meetings.ts'
import { MeetingQueue, type RawSegment } from '../src/main/meetingQueue.ts'
import type { Meeting, MeetingChannel, MeetingPart, PartStatus, TranscriptItem } from '../src/shared/types.ts'
import {
  buildTranscript, failedNotice, falaCopyText, keepSegment, meetingStatus, recordingNotice, stoppedNotice, transcriptionNotice
} from '../src/main/meetingText.ts'
import { QuotaLedger, type QuotaEntry } from '../src/main/quota.ts'

const base: Meeting = {
  id: 'm', title: 't', startedAt: 0, durationMs: 120_000, stopped: true,
  waitingReason: null, parts: [], lostChannels: []
}
const part = (channel: MeetingChannel, status: PartStatus, segments: MeetingPart['segments'] = [], index = 1, startMs = 0): MeetingPart =>
  ({ channel, index, startMs, durationMs: 600_000, peak: 0.2, status, attempts: 0, segments })
type Row = [MeetingChannel, number, number, string]
const meetingWith = (rows: Row[]): Meeting => ({
  ...base,
  parts: (['mic', 'system'] as const).map((c) =>
    part(c, 'done', rows.filter((r) => r[0] === c).map(([, startMs, endMs, text]) => ({ startMs, endMs, text }))))
})
const withPart = (status: PartStatus): Meeting => ({ ...base, parts: [part('mic', 'done'), part('system', status, [], 2, 600_000)] })
const withLostChannel = (channel: MeetingChannel, atMs: number): Meeting => ({ ...base, lostChannels: [{ channel, atMs }] })
const allSkipped = (): Meeting => ({ ...base, parts: [part('mic', 'skipped'), part('system', 'skipped')] })
type Fala = Extract<TranscriptItem, { kind: 'fala' }>
const falas = (m: Meeting): Fala[] => buildTranscript(m).filter((x): x is Fala => x.kind === 'fala')
const gaps = (m: Meeting) => buildTranscript(m).filter((x) => x.kind === 'gap')
const range = (a: number, b: number): number[] => Array.from({ length: b - a }, (_, i) => a + i)

assert.deepEqual(
  falas(meetingWith([['mic', 0, 2000, 'Oi'], ['mic', 3000, 5000, 'tudo bem'], ['system', 6000, 8000, 'Sim']])).map((x) => [x.speaker, x.text]),
  [['you', 'Oi tudo bem'], ['others', 'Sim']]
)
assert.deepEqual(falas(meetingWith([
  ['mic', 258_000, 259_000, 'Fechou, falou. To V'],
  ['system', 258_000, 259_000, 'To V'],
  ['system', 261_000, 262_000, 'To V To V To V'],
  ['mic', 288_000, 289_000, 'To Viox, Spoke'],
  ['mic', 318_000, 319_000, 'To Vapore Spoke'],
  ['mic', 322_000, 323_000, 'Abre o To Voice, Spoke.'],
  ['system', 325_000, 326_000, 'Tô vendo, Spoke.']
])).map(({ startMs, speaker, text }) => [startMs, speaker, text]), [
  [258_000, 'you', 'Fechou, falou.'],
  [322_000, 'you', 'Abre o To Voice, Spoke.'],
  [325_000, 'others', 'Tô vendo, Spoke.']
], 'limpa transcrições salvas sem mexer nas falas ou nos horários')
assert.equal(falas(meetingWith([['system', 0, 1000, 'A'], ['system', 4000, 5000, 'B']])).length, 2, 'intervalo de 3 s separa')
assert.equal(falas(meetingWith(range(0, 12).map((i): Row => ['system', i * 5000, i * 5000 + 4000, `s${i}`]))).length, 2, 'fala termina ao passar de 45 s')
assert.deepEqual(falas(meetingWith([['mic', 0, 1000, 'A'], ['system', 0, 1000, 'B']])).map((f) => f.text), ['A', 'B'], 'mesmo início: ordem estável')
assert.equal(gaps(withPart('pending'))[0].text, '[trecho ainda não transcrito]')
assert.equal(gaps(withPart('failed'))[0].text, '[trecho que não pôde ser transcrito]')
assert.equal(gaps(withLostChannel('system', 60_000))[0].startMs, 60_000)
assert.equal(gaps(withPart('skipped')).length, 0, 'parte silenciosa não vira lacuna')
assert.equal(meetingStatus(allSkipped()), 'done', 'sem falas termina como done')
assert.equal(meetingStatus(withPart('failed')), 'done_with_gaps')
assert.equal(meetingStatus(withLostChannel('mic', 1)), 'done_with_gaps')
assert.equal(meetingStatus(withPart('pending')), 'transcribing')
assert.equal(meetingStatus({ ...withPart('pending'), waitingReason: 'limite' }), 'waiting')
assert.equal(meetingStatus({ ...withPart('pending'), stopped: false }), 'recording')
assert.equal(falaCopyText({ kind: 'fala', id: '1', speaker: 'you', startMs: 0, endMs: 1, text: 'Oi' }), 'Você: Oi')
assert.equal(falaCopyText({ kind: 'fala', id: '2', speaker: 'others', startMs: 0, endMs: 1, text: 'Oi' }), 'Outros: Oi')
assert.equal(keepSegment(0.1), true)
assert.equal(keepSegment(0.9), false)

// janelinha de aviso
assert.equal(recordingNotice({ ...base, durationMs: 59_999 }), 'accidental')
assert.equal(recordingNotice({ ...base, durationMs: 60_000 }), 'saved')
assert.equal(recordingNotice({ ...base, durationMs: 60_000, lostChannels: [{ channel: 'mic', atMs: 750_000 }] }), 'saved_with_failure')
const accidental = stoppedNotice({ ...base, id: 'x', durationMs: 5000 })
assert.deepEqual(
  [accidental.title, accidental.body, accidental.secondary, accidental.primary, accidental.meetingId, accidental.autoCloseMs],
  ['Começou sem querer?', 'Apenas alguns segundos foram gravados. Mantenha esta reunião ou descarte-a.',
    { label: 'Descartar', action: 'discard' }, { label: 'Manter', action: 'keep' }, 'x', undefined]
)
const savedNotice = stoppedNotice({ ...base, durationMs: 32 * 60_000 })
assert.deepEqual(
  [savedNotice.title, savedNotice.body, savedNotice.secondary.label, savedNotice.primary.label, savedNotice.autoCloseMs],
  ['Reunião gravada', '32 min gravados. A transcrição já começou.', 'Fechar', 'Abrir', 10_000]
)
assert.equal(stoppedNotice({ ...base, durationMs: 60_000 }).body, '1 min gravado. A transcrição já começou.')
const lostMic = { ...base, durationMs: 900_000, lostChannels: [{ channel: 'mic' as const, atMs: 750_000 }] }
assert.deepEqual(
  [stoppedNotice(lostMic).title, stoppedNotice(lostMic).body, stoppedNotice(lostMic).autoCloseMs],
  ['Reunião gravada com falha', 'O microfone desconectou aos 12:30.', undefined]
)
assert.equal(stoppedNotice({ ...lostMic, lostChannels: [{ channel: 'system', atMs: 4_505_000 }] }).body, 'O som do computador desconectou aos 75:05.')
const failed = failedNotice('Não consegui abrir o microfone escolhido')
assert.deepEqual(
  [failed.title, failed.body, failed.secondary, failed.primary, failed.autoCloseMs],
  ['Não foi possível gravar', 'Não consegui abrir o microfone escolhido', { label: 'Fechar', action: 'dismiss' }, { label: 'Configurações', action: 'settings' }, undefined]
)
const ready = transcriptionNotice({ ...allSkipped(), title: 'Reunião de 03/11 às 14:30' })!
assert.deepEqual([ready.title, ready.body, ready.autoCloseMs], ['Transcrição pronta', 'Reunião de 03/11 às 14:30', 10_000], 'só silêncio também termina')
assert.equal(transcriptionNotice(base)?.title, 'Transcrição pronta', 'sem nenhuma parte também termina')
const gappy = transcriptionNotice(withPart('failed'))!
assert.deepEqual([gappy.title, gappy.primary.action, gappy.autoCloseMs], ['Transcrição incompleta', 'open', undefined])
assert.equal(transcriptionNotice(lostMic)?.body, 'O microfone desconectou aos 12:30.')
assert.equal(transcriptionNotice(withPart('pending')), null, 'ainda transcrevendo')
assert.equal(transcriptionNotice({ ...withPart('pending'), stopped: false }), null)
assert.equal(transcriptionNotice({ ...withPart('pending'), waitingReason: 'Sem conexão com a Groq' })?.body, 'Sem conexão com a Groq')

// limite da Groq
const q = new QuotaLedger([], () => {})
assert.equal(q.queueWaitMs(600, 0), 0)
for (let i = 0; i < 9; i++) q.record(600, i * 1000)
assert.ok(q.queueWaitMs(600, 10_000) > 0, 'nove partes usam os 80% da hora')
assert.equal(q.queueWaitMs(600, 3_600_001 + 9000), 0, 'a hora anda')
const dia = new QuotaLedger([{ at: 0, seconds: 23_040 }], () => {})
assert.ok(dia.queueWaitMs(600, 7_200_000) > 0, 'limite diário também segura')
const min = new QuotaLedger([], () => {})
min.record(1, 0)
assert.equal(min.queueWaitMs(5750, 0), 0, 'envio curto conta como 10 s, a cobrança mínima')
assert.ok(min.queueWaitMs(5751, 0) > 0)
let saved: QuotaEntry[] = []
new QuotaLedger([{ at: 0, seconds: 10 }], (e) => { saved = e }).record(600, 90_000_000)
assert.equal(saved.length, 1, 'entradas com mais de 24 h saem')

// reuniões em disco
const tmp = mkdtempSync(join(tmpdir(), 'tv-meetings-'))
const buf = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer
const s = new MeetingStore(tmp)
const created = s.create(Date.UTC(2026, 10, 3, 17, 30))
assert.match(created.title, /^Reunião de \d\d\/\d\d às \d\d:\d\d$/)
s.appendChunk(created.id, 'mic', 1, 0, buf('ab'))
s.appendChunk(created.id, 'mic', 1, 0, buf('cd'))
assert.equal(readFileSync(s.partPath(created.id, 'mic', 1), 'utf8'), 'abcd')
assert.equal(basename(s.partPath(created.id, 'system', 12)), 'system-0012.webm')
s.finishPart(created.id, 'mic', 1, 5000, 0.2)
assert.equal(s.get(created.id)!.parts[0].status, 'pending')
assert.equal(s.get(created.id)!.parts.length, 1, 'pedaços da mesma parte não duplicam')

// queda: parte aberta e reunião sem parar (Review Focus 1)
const crashed = s.create(2)
s.appendChunk(crashed.id, 'system', 1, 0, buf('x'))
const fresh = new MeetingStore(tmp)
assert.deepEqual(fresh.recoverInterrupted().map((r) => r.id).sort(), [created.id, crashed.id].sort())
assert.equal(fresh.get(crashed.id)!.stopped, true)
assert.equal(fresh.get(crashed.id)!.parts[0].status, 'pending')
assert.equal(fresh.get(crashed.id)!.parts[0].peak, 1, 'parte recuperada não pode ser tratada como silêncio')
assert.equal(fresh.recoverInterrupted().length, 0, 'segunda abertura não repete')

// meta.json corrompido não derruba a lista nem é apagado
mkdirSync(join(tmp, 'ruim'))
writeFileSync(join(tmp, 'ruim', 'meta.json'), '{')
assert.ok(fresh.list().every((x) => x.id !== 'ruim'))
assert.ok(existsSync(join(tmp, 'ruim', 'meta.json')))

assert.deepEqual(fresh.list().map((x) => x.id), [crashed.id, created.id].sort((a, b) => (a === created.id ? -1 : 1)), 'mais recente primeiro')
fresh.delete(created.id)
assert.equal(existsSync(join(tmp, created.id)), false)
assert.equal(fresh.update(created.id, () => {}), null, 'update de reunião apagada não recria a pasta')
assert.equal(existsSync(join(tmp, created.id)), false)
fresh.delete('../fora')
assert.ok(existsSync(tmp), 'id inválido não sai da pasta de reuniões')

// fila de transcrição
const qDir = mkdtempSync(join(tmpdir(), 'tv-queue-'))
const qStore = new MeetingStore(qDir)
let responses: (RawSegment[] | Error)[] = []
let calls = 0
let onCall: (() => void) | null = null
let dictating = false
let holdSleep = false
const slept: number[] = []
let releaseSleep: () => void = () => {}
const groqError = (message: string, status?: number, retryAfterSec?: number): Error =>
  Object.assign(new Error(message), { status, retryAfterSec })
const newQueue = (quota = new QuotaLedger([], () => {})): MeetingQueue =>
  new MeetingQueue({
    store: qStore,
    quota,
    transcribe: async () => {
      calls++
      onCall?.()
      const next = responses.shift() ?? []
      if (next instanceof Error) throw next
      return next
    },
    fixText: (text) => text.replace('zap', 'WhatsApp'),
    isDictating: () => dictating,
    onChange: () => {},
    now: () => 1000,
    sleep: (ms) => {
      slept.push(ms)
      return holdSleep ? new Promise((r) => { releaseSleep = r }) : new Promise((r) => setImmediate(r))
    }
  })
const stoppedMeeting = (...parts: MeetingPart[]): string => {
  const { id } = qStore.create(1)
  qStore.update(id, (m) => { m.stopped = true; m.parts = parts })
  return id
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20))
const pending = (peak = 0.2, startMs = 600_000, index = 2): MeetingPart => ({ ...part('mic', 'pending', [], index, startMs), peak })
const reset = (): void => { responses = []; calls = 0; onCall = null; dictating = false; holdSleep = false; slept.length = 0 }

{
  responses = [[
    { start: 1, end: 2, text: ' oi no zap, To V, Tô V! ', no_speech_prob: 0.1 },
    { start: 2, end: 3, text: 'To V To V To V', no_speech_prob: 0.1 },
    { start: 3, end: 4, text: 'Obrigado', no_speech_prob: 0.9 }
  ]]
  const id = stoppedMeeting(pending())
  const queue = newQueue()
  queue.kick()
  await queue.whenIdle()
  const got = qStore.get(id)!.parts[0]
  assert.deepEqual(got.segments, [{ startMs: 601_000, endMs: 602_000, text: 'oi no WhatsApp' }], 'offset, filtro e dicionário')
  assert.equal(got.status, 'done')
  qStore.delete(id)
}
{
  reset()
  const id = stoppedMeeting(pending(0))
  const queue = newQueue()
  queue.kick()
  await queue.whenIdle()
  assert.equal(calls, 0, 'parte silenciosa não é enviada')
  assert.equal(qStore.get(id)!.parts[0].status, 'skipped')
  qStore.delete(id)
}
{
  reset()
  const id = stoppedMeeting(pending())
  dictating = true
  const queue = newQueue()
  queue.kick()
  await tick()
  assert.equal(calls, 0, 'ditado em andamento pausa a fila')
  dictating = false
  await queue.whenIdle()
  assert.equal(calls, 1)
  qStore.delete(id)
}
{
  reset()
  const quota = new QuotaLedger([], () => {})
  for (let i = 0; i < 9; i++) quota.record(600, 1000)
  const id = stoppedMeeting(pending())
  holdSleep = true
  const queue = newQueue(quota)
  queue.kick()
  await tick()
  assert.equal(calls, 0, 'sem folga no limite local não envia')
  assert.equal(qStore.get(id)!.waitingReason, 'Aguardando limite da Groq')
  assert.equal(transcriptionNotice(qStore.get(id)!), null, 'esperar o limite não é fim da transcrição')
  assert.ok(slept[0] > 0)
  qStore.delete(id)
  holdSleep = false
  releaseSleep()
  await queue.whenIdle()
}
{
  reset()
  responses = [groqError('limite', 429, 30)]
  const id = stoppedMeeting(pending())
  holdSleep = true
  const queue = newQueue()
  queue.kick()
  await tick()
  assert.equal(slept[0], 30_000, 'respeita retry-after')
  assert.equal(qStore.get(id)!.parts[0].attempts, 0, '429 não conta como tentativa')
  assert.equal(qStore.get(id)!.waitingReason, 'Aguardando limite da Groq')
  holdSleep = false
  releaseSleep()
  await queue.whenIdle()
  assert.equal(qStore.get(id)!.parts[0].status, 'done', 'continua sozinha')
  assert.equal(qStore.get(id)!.waitingReason, null)
  qStore.delete(id)
}
{
  reset()
  responses = [groqError('ruim', 400), groqError('ruim', 400), groqError('ruim', 400)]
  const id = stoppedMeeting(part('mic', 'pending', [], 1, 0), pending())
  const parts = (): MeetingPart[] => qStore.get(id)!.parts
  qStore.update(id, (m) => { m.parts[0].peak = 0.2 })
  const queue = newQueue()
  queue.kick()
  await queue.whenIdle()
  assert.equal(parts()[0].status, 'failed', 'três erros de arquivo desistem da parte')
  assert.equal(parts()[0].attempts, 3)
  assert.equal(parts()[1].status, 'done', 'a parte seguinte não fica bloqueada')
  qStore.delete(id)
}
{
  reset()
  responses = [groqError('Sem conexão com a Groq (ERR_FAILED)')]
  const id = stoppedMeeting(pending())
  const queue = newQueue()
  queue.kick()
  await queue.whenIdle()
  assert.equal(qStore.get(id)!.parts[0].status, 'pending', 'sem rede fica pendente')
  assert.equal(qStore.get(id)!.waitingReason, 'Sem conexão com a Groq (ERR_FAILED)')
  assert.equal(transcriptionNotice(qStore.get(id)!)?.title, 'Transcrição incompleta', 'fila parada por rede avisa')
  assert.equal(calls, 1, 'e a fila para até o próximo kick')
  queue.kick()
  await queue.whenIdle()
  assert.equal(qStore.get(id)!.parts[0].status, 'done', 'tentar de novo funciona')
  qStore.delete(id)
}
{
  reset()
  const id = stoppedMeeting(pending())
  onCall = () => qStore.delete(id)
  const queue = newQueue()
  queue.kick()
  await queue.whenIdle()
  assert.equal(existsSync(join(qDir, id)), false, 'reunião apagada durante a transcrição não volta')
}
{
  reset()
  const held = stoppedMeeting(pending())
  const queue = newQueue()
  queue.hold(held)
  queue.kick()
  await queue.whenIdle()
  assert.equal(calls, 0, 'reunião aguardando decisão não gasta limite')
  queue.release(held)
  await queue.whenIdle()
  assert.equal(calls, 1, 'manter libera a transcrição')
  qStore.delete(held)
}

// achados da revisão final
{
  const rDir = mkdtempSync(join(tmpdir(), 'tv-review-'))
  const r = new MeetingStore(rDir)

  // parte aberta em reunião já parada volta para a fila
  const stuck = r.create(1)
  r.appendChunk(stuck.id, 'mic', 1, 0, buf('x'))
  r.update(stuck.id, (m) => { m.stopped = true })
  assert.deepEqual(r.recoverInterrupted().map((m) => m.id), [stuck.id], 'parte recording em reunião parada é recuperada')
  assert.equal(r.get(stuck.id)!.parts[0].status, 'pending')

  // meta.json danificado depois de criar a parte não perde os pedaços seguintes
  const damaged = r.create(2)
  r.appendChunk(damaged.id, 'mic', 1, 0, buf('ab'))
  writeFileSync(join(rDir, damaged.id, 'meta.json'), '')
  r.appendChunk(damaged.id, 'mic', 1, 0, buf('cd'))
  assert.equal(readFileSync(r.partPath(damaged.id, 'mic', 1), 'utf8'), 'abcd', 'pedaço não depende do meta.json')

  // queda de energia: meta.json zerado, reunião reconstruída pelos áudios
  const lost = r.create(3)
  writeFileSync(r.partPath(lost.id, 'mic', 1), 'x')
  writeFileSync(r.partPath(lost.id, 'system', 2), 'y')
  writeFileSync(join(rDir, lost.id, 'meta.json'), '')
  const rebuilt = new MeetingStore(rDir).recoverInterrupted().find((m) => m.id === lost.id)
  assert.ok(rebuilt, 'reunião com meta.json zerado volta')
  assert.deepEqual(rebuilt.parts.map((p) => [p.channel, p.index, p.startMs, p.status]).sort(), [['mic', 1, 0, 'pending'], ['system', 2, 600_000, 'pending']])

  // ids e canais vindos por IPC não saem da pasta de reuniões
  assert.throws(() => r.partPath('../fora', 'mic', 1))
  assert.throws(() => r.partPath(lost.id, '../fora' as MeetingChannel, 1))
  assert.throws(() => r.partPath(lost.id, 'mic', 1.5))
  assert.equal(r.update('../fora', () => {}), null)
}
{
  reset()
  const huge = { ...pending(), durationMs: 10_000_000 }
  const id = stoppedMeeting(huge)
  const queue = newQueue()
  queue.kick()
  await queue.whenIdle()
  assert.equal(qStore.get(id)!.parts[0].status, 'done', 'duração inflada não trava a fila')
  qStore.delete(id)
}
{
  reset()
  responses = [[{ start: 0, end: 1, text: ' . Vamos lá', no_speech_prob: 0.1 }]]
  const id = stoppedMeeting(pending())
  const queue = newQueue()
  queue.kick()
  await queue.whenIdle()
  assert.equal(qStore.get(id)!.parts[0].segments[0].text, 'Vamos lá', 'sem pontuação solta no início')
  qStore.delete(id)
}
{
  reset()
  responses = [[{ start: 0, end: 1, text: ' sim, sem dúvida', no_speech_prob: 0.1 }]]
  const id = stoppedMeeting(pending())
  const queue = newQueue()
  queue.kick()
  await queue.whenIdle()
  assert.equal(qStore.get(id)!.parts[0].segments[0].text, 'sim, sem dúvida', 'limpeza não come letras')
  qStore.delete(id)
}
{
  reset()
  const id = stoppedMeeting(pending())
  const failing = Object.create(qStore) as MeetingStore
  failing.update = () => { throw new Error('EPERM') }
  const queue = new MeetingQueue({
    store: failing,
    quota: new QuotaLedger([], () => {}),
    transcribe: async () => [],
    fixText: (t) => t,
    isDictating: () => false,
    onChange: () => {},
    sleep: async () => {}
  })
  queue.kick()
  await queue.whenIdle()
  assert.equal(qStore.get(id)!.parts[0].status, 'pending', 'erro de disco não mata a fila nem perde a parte')
  qStore.delete(id)
}

// Análise e exportação usam a mesma transcrição, inclusive em reuniões longas.
const analysisMeeting = meetingWith([['mic', 0, 600, 'A'.repeat(11_900)], ['system', 5000, 6000, 'B'.repeat(300)]])
const analysisTranscript = buildTranscript(analysisMeeting)
const chunks: string[] = []
const content = await analyzeTranscript(analysisTranscript, async (chunk) => {
  chunks.push(chunk)
  return parseMeetingAnalysis(JSON.stringify({
    summary: ['Campanha <abril> & maio'],
    tasks: [{ text: 'Enviar briefing', owner: 'João', due: chunks.length === 2 ? 'sexta-feira' : null }]
  }))
})
assert.equal(chunks.length, 2)
assert.match(chunks[0], /Você:/)
assert.match(chunks[1], /Outros:/)
assert.deepEqual(content.tasks, [{ text: 'Enviar briefing', owner: 'João', due: 'sexta-feira' }])
assert.throws(() => parseMeetingAnalysis('{"summary":[],"tasks":[{}]}'))
assert.deepEqual(await analyzeTranscript([], async () => { throw new Error('sem áudio falado') }), { tasks: [], summary: [] })

const report = {
  meeting: { ...analysisMeeting, analysis: { status: 'ready' as const, ...content } },
  status: 'done' as const,
  transcript: analysisTranscript
}
const reportText = meetingReportText(report)
const reportHtml = meetingReportHtml(report, '')
assert.match(reportText, /Tarefas[\s\S]*Enviar briefing[\s\S]*O que foi falado[\s\S]*Transcrição[\s\S]*Outros:/)
assert.match(reportHtml, /Campanha &lt;abril&gt; &amp; maio/)
assert.match(reportHtml, /To Voice/)
assert.match(reportHtml, /B{300}/)

console.log('meetings: ok')
