import type { MeetingDetail } from '../shared/types'
import { clock, falaCopyText } from './meetingText.ts'

// cabe no limite por minuto do plano gratuito da Groq
export const MAX_CONTEXT_CHARS = 12_000

const fold = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/**
 * Contexto para uma pergunta: resumo e tarefas primeiro, depois as falas que citam
 * as palavras da pergunta e, sobrando espaço, o restante da conversa.
 */
export function meetingContext(details: MeetingDetail[], question: string, max = MAX_CONTEXT_CHARS): string {
  const terms = [...new Set(fold(question).match(/[\p{L}\p{N}]{4,}/gu) ?? [])]
  const hits = (text: string): number => {
    const folded = fold(text)
    return terms.filter((t) => folded.includes(t)).length
  }

  let size = 0
  const blocks = details
    .map((detail) => {
      const { meeting, transcript } = detail
      const analysis = meeting.analysis?.status === 'ready' ? meeting.analysis : null
      const head = [
        `## ${meeting.title} (${new Date(meeting.startedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })})`,
        ...(analysis?.summary ?? []).map((s) => `- ${s}`),
        ...(analysis?.tasks ?? []).map((t) => `- Tarefa${t.done ? ' concluída' : ''}: ${[t.text, t.owner, t.due].filter(Boolean).join(' | ')}`),
        ...(meeting.notes?.trim() ? [`Anotações: ${meeting.notes.trim()}`] : [])
      ].join('\n')
      const lines = transcript.flatMap((item, order) =>
        item.kind === 'fala' ? [{ order, text: `[${clock(item.startMs)}] ${falaCopyText(item)}` }] : []
      )
      return { head, startedAt: meeting.startedAt, lines, score: hits(head) + lines.reduce((n, l) => n + hits(l.text), 0) }
    })
    .sort((a, b) => b.score - a.score || b.startedAt - a.startedAt)
    .flatMap((block) => {
      const head = block.head.slice(0, max - size)
      if (!head) return []
      size += head.length + 2
      return [{ ...block, head, picked: [] as { order: number; text: string }[] }]
    })

  const candidates = blocks
    .flatMap((block) => block.lines.map((line) => ({ block, line, score: hits(line.text) })))
    .filter((c) => c.score > 0 || details.length === 1)
    .sort((a, b) => b.score - a.score)
  for (const { block, line } of candidates) {
    if (size + line.text.length + 1 > max) continue
    size += line.text.length + 1
    block.picked.push(line)
  }

  return blocks
    .map((b) => [b.head, ...b.picked.sort((x, y) => x.order - y.order).map((l) => l.text)].join('\n'))
    .join('\n\n')
}
