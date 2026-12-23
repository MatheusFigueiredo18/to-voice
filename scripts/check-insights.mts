// Autoteste de Insights, contexto de app e perguntas: node --no-warnings scripts/check-insights.mts
import assert from 'node:assert/strict'
import type { HistoryItem, MeetingDetail } from '../src/shared/types.ts'
import { migrateSettings } from '../src/shared/migrate.ts'
import { dayKey, emptyStats, heatmap, mostUsedWord, peakHour, recordDictation, statsFromHistory, streaks, totals } from '../src/shared/stats.ts'
import { appCategory, styleContext } from '../src/main/appContext.ts'
import { meetingContext } from '../src/main/meetingAsk.ts'

const at = (day: number, words = 60): HistoryItem => ({
  id: String(day), timestamp: new Date(2026, 11, day, 23, 50).getTime(), rawText: '', finalText: '', durationMs: 30_000,
  latencyMs: 0, words, mode: 'ptt', status: 'ok', app: 'chrome', category: 'email'
})
const now = new Date(2026, 11, 23, 9)

const stats = statsFromHistory([at(22), at(21), at(20), at(10), at(9), at(8), at(7), { ...at(23), status: 'error' }])
assert.deepEqual(streaks(stats.days, now), { current: 3, longest: 4 }, 'hoje sem ditado não zera a sequência')
assert.equal(streaks(stats.days, new Date(2026, 11, 24)).current, 0, 'um dia inteiro sem ditar zera')
recordDictation(stats, at(23))
assert.equal(streaks(stats.days, now).current, 4, 'ditar hoje soma um dia')
assert.deepEqual(streaks({}, now), { current: 0, longest: 0 })
assert.deepEqual(streaks({ '2026-02-28': { words: 1, ms: 1, count: 1 }, '2026-03-01': { words: 1, ms: 1, count: 1 } }, now).longest, 2, 'vira o mês')
assert.deepEqual(totals(stats.days), { words: 480, wpm: 120, count: 8 })
assert.equal(totals({}).wpm, 0, 'sem dados não divide por zero')
assert.equal(stats.apps.chrome, 480)
assert.equal(stats.categories.email, 480)

const grid = heatmap(stats.days, 15, 0, now)
assert.equal(grid.length, 15)
assert.ok(grid.every((w) => w.length === 7 && w[0].date.getDay() === 0), 'semanas começam no domingo')
const cells = grid.flat()
assert.equal(cells.filter((c) => c.today).length, 1)
assert.equal(cells.find((c) => c.today)?.key, dayKey(now))
assert.ok(cells.filter((c) => c.future).every((c) => c.date > now))
assert.equal(cells.find((c) => c.key === '2026-12-22')?.level, 4)
assert.equal(cells.find((c) => c.key === '2026-12-15')?.level, 0)
assert.ok(heatmap(emptyStats().days, 15, 1, now).at(-1)![6].date < grid[0][0].date, 'voltar mostra o bloco anterior')

assert.equal(mostUsedWord(['O cliente pediu para você', 'cliente novo']), 'cliente')
assert.equal(mostUsedWord([]), null)
assert.equal(peakHour([new Date(2026, 1, 1, 14).getTime(), new Date(2026, 1, 2, 14).getTime(), new Date(2026, 1, 2, 9).getTime()]), 14)

for (const [process, title, expected] of [
  ['chrome', 'Caixa de entrada (3) - fulano - Gmail', 'email'],
  ['chrome', '(2) WhatsApp Business', 'personal'],
  ['msedge', 'Claude', 'ai'],
  ['chrome', 'Notícias', 'other'],
  ['WhatsApp.Root', 'WhatsApp', 'personal'],
  ['Slack', 'geral', 'work'],
  ['WINWORD', 'Contrato', 'docs'],
  ['', '', 'other']
] as const) assert.equal(appCategory(process, title), expected, `${process} / ${title}`)
assert.equal(styleContext('ai'), 'other')
assert.equal(styleContext('email'), 'email')

// quem vem da 0.3.8 mantém o comportamento que tinha
const old = migrateSettings({ style: 'formal', formattingEnabled: false, hotkey: [65] })
assert.deepEqual(old.styles, { personal: 'formal', work: 'formal', email: 'formal', other: 'formal' })
assert.equal(old.cleanup, 'none')
assert.deepEqual(old.hotkey, [65])
assert.ok(!('style' in old) && !('formattingEnabled' in old))
assert.equal(migrateSettings({ formattingEnabled: true }).cleanup, 'light')
assert.equal(migrateSettings({ ...old, cleanup: 'high' }).cleanup, 'high', 'a segunda abertura não desfaz a escolha')

const meeting = (id: string, startedAt: number, speech: string[], summary: string[] = []): MeetingDetail => ({
  status: 'done',
  meeting: { id, title: `Reunião ${id}`, startedAt, durationMs: 1, stopped: true, waitingReason: null, parts: [], lostChannels: [], analysis: { status: 'ready', summary, tasks: [] } },
  transcript: speech.map((text, i) => ({ kind: 'fala', id: `f${i}`, speaker: 'you', startMs: i * 1000, endMs: i * 1000 + 900, text }))
})
const context = meetingContext([meeting('A', 1, ['falamos do orçamento de março', 'tchau']), meeting('B', 2, ['nada a ver'])], 'Qual foi o orcamento?')
assert.ok(context.indexOf('Reunião A') < context.indexOf('Reunião B'), 'a reunião que cita a pergunta vem primeiro')
assert.ok(context.includes('orçamento de março') && !context.includes('nada a ver'))
const long = meetingContext([meeting('C', 1, Array.from({ length: 2000 }, (_, i) => `fala número ${i} com algum texto`))], 'resuma')
assert.ok(long.length <= 12_000, 'respeita o limite da Groq')

console.log('insights: ok')
