import type { AppCategory, HistoryItem, Stats } from './types'

export const emptyStats = (): Stats => ({ days: {}, apps: {}, categories: {} })

/** Dia local, para a sequência virar à meia-noite de quem usa. */
export function dayKey(ts: number | Date): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

export function recordDictation(
  stats: Stats,
  item: Pick<HistoryItem, 'timestamp' | 'words' | 'durationMs' | 'app' | 'category'>
): void {
  const day = (stats.days[dayKey(item.timestamp)] ??= { words: 0, ms: 0, count: 0 })
  day.words += item.words
  day.ms += item.durationMs
  day.count += 1
  if (item.app) stats.apps[item.app] = (stats.apps[item.app] ?? 0) + item.words
  if (item.category) stats.categories[item.category] = (stats.categories[item.category] ?? 0) + item.words
}

/** Primeira abertura da versão com Insights: aproveita o histórico que já existe. */
export function statsFromHistory(history: HistoryItem[]): Stats {
  const stats = emptyStats()
  for (const h of history) if (h.status === 'ok') recordDictation(stats, h)
  return stats
}

/** Quem ainda não ditou hoje não perde a sequência até o dia acabar. */
export function streaks(days: Stats['days'], now = new Date()): { current: number; longest: number } {
  const active = (d: Date): boolean => (days[dayKey(d)]?.count ?? 0) > 0
  const today = addDays(now, 0)
  let current = 0
  for (let d = active(today) ? today : addDays(today, -1); active(d); d = addDays(d, -1)) current++

  let longest = 0
  let run = 0
  let previous = ''
  for (const key of Object.keys(days).filter((k) => days[k].count > 0).sort()) {
    const [y, m, d] = key.split('-').map(Number)
    run = dayKey(new Date(y, m - 1, d - 1)) === previous ? run + 1 : 1
    longest = Math.max(longest, run)
    previous = key
  }
  return { current, longest }
}

export function totals(days: Stats['days']): { words: number; wpm: number; count: number } {
  const all = Object.values(days)
  const words = all.reduce((n, d) => n + d.words, 0)
  const minutes = all.reduce((n, d) => n + d.ms, 0) / 60_000
  return { words, wpm: minutes > 0 ? Math.round(words / minutes) : 0, count: all.reduce((n, d) => n + d.count, 0) }
}

export interface HeatDay {
  key: string
  date: Date
  words: number
  level: 0 | 1 | 2 | 3 | 4
  future: boolean
  today: boolean
}

/** Semanas de domingo a sábado; `offset` anda para trás em blocos inteiros. */
export function heatmap(days: Stats['days'], weeks: number, offset = 0, now = new Date()): HeatDay[][] {
  const today = addDays(now, 0)
  const start = addDays(today, -today.getDay() - 7 * (weeks - 1) - 7 * weeks * offset)
  const grid = Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)))
  const max = Math.max(1, ...Object.values(days).map((d) => d.words))
  return grid.map((week) =>
    week.map((date) => {
      const key = dayKey(date)
      const words = days[key]?.words ?? 0
      return {
        key,
        date,
        words,
        // raiz quadrada: um dia fora da curva não apaga os outros
        level: (words === 0 ? 0 : Math.max(1, Math.ceil(Math.sqrt(words / max) * 4))) as HeatDay['level'],
        future: date > today,
        today: key === dayKey(today)
      }
    })
  )
}

const WORD_LADDER: [number, string][] = [
  [300, 'Você já escreveu uma página de livro.'],
  [1_500, 'Você já escreveu um artigo de revista.'],
  [5_000, 'Você já escreveu um capítulo de livro.'],
  [17_000, 'Você já escreveu uma novela curta.'],
  [60_000, 'Você já escreveu um livro inteiro.'],
  [180_000, 'Você já escreveu uma trilogia.'],
  [600_000, 'Você já escreveu uma estante de livros.']
]
const HOUR_LADDER: [number, string][] = [
  [0.25, 'Tempo de ouvir 4 músicas.'],
  [0.75, 'Tempo de ouvir um álbum inteiro.'],
  [2, 'Tempo de ver um filme.'],
  [4.5, 'Tempo de correr uma maratona.'],
  [9, 'Tempo de cruzar o Atlântico de avião.'],
  [24, 'Um dia inteiro de conversa.'],
  [72, 'Tempo de voar até a Lua.']
]
const step = (ladder: [number, string][], value: number): string | null =>
  ladder.filter(([min]) => value >= min).at(-1)?.[1] ?? null
export const wordsMilestone = (words: number): string => step(WORD_LADDER, words) ?? 'Continue ditando para chegar à primeira página.'
export const hoursMilestone = (hours: number): string => step(HOUR_LADDER, hours) ?? 'Grave uma reunião para começar.'

const STOPWORDS = new Set(
  ('para como mais isso esse essa este esta aqui você voce vocês porque quando também tambem então entao muito pode ' +
    'fazer está esta estão estao tudo todo toda todos todas onde pela pelo pelas pelos seus suas minha minhas meus ' +
    'nosso nossa dele dela deles delas depois antes ainda sobre entre qual quais quero tenho temos tinha seria ' +
    'gente coisa coisas aquele aquela assim agora sempre mesmo mesma cada outro outra outros outras sendo fosse foram ' +
    'that this with have from your what will would there their about just like they them then than were been').split(' ')
)

export function mostUsedWord(texts: string[]): string | null {
  const counts = new Map<string, number>()
  for (const text of texts) {
    for (const word of text.toLocaleLowerCase('pt-BR').match(/\p{L}{4,}/gu) ?? []) {
      if (!STOPWORDS.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1)
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

export function peakHour(timestamps: number[]): number | null {
  if (timestamps.length === 0) return null
  const hours = Array<number>(24).fill(0)
  for (const ts of timestamps) hours[new Date(ts).getHours()]++
  return hours.indexOf(Math.max(...hours))
}

export const CATEGORY_LABEL: Record<AppCategory, string> = {
  ai: 'Prompts de IA',
  personal: 'Mensagens pessoais',
  work: 'Mensagens de trabalho',
  email: 'E-mails',
  docs: 'Documentos',
  other: 'Outras tarefas'
}

const WORD_MARKS = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000]
const STREAK_MARKS = [7, 30, 50, 100, 200, 365]

/** Marco que este ditado acabou de cruzar. */
export function milestone(before: { words: number; streak: number }, after: { words: number; streak: number }): string | null {
  const words = WORD_MARKS.findLast((m) => before.words < m && after.words >= m)
  if (words) return `${words.toLocaleString('pt-BR')} palavras ditadas`
  const days = STREAK_MARKS.find((m) => before.streak < m && after.streak >= m)
  return days ? `${days} dias seguidos ditando` : null
}
