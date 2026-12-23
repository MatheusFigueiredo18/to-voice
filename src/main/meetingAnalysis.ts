import type { MeetingAnalysisContent, MeetingTask, TranscriptItem } from '../shared/types'
import { clock, falaCopyText } from './meetingText.ts'

const MAX_CHARS = 12_000

export async function analyzeTranscript(
  transcript: TranscriptItem[],
  analyze: (content: string) => Promise<MeetingAnalysisContent>
): Promise<MeetingAnalysisContent> {
  const result: MeetingAnalysisContent = { summary: [], tasks: [] }
  if (!transcript.some((item) => item.kind === 'fala')) return result

  const chunks: string[] = []
  let chunk = ''
  for (const item of transcript) {
    let line = `[${clock(item.startMs)}] ${item.kind === 'fala' ? falaCopyText(item) : item.text}\n`
    if (chunk && chunk.length + line.length > MAX_CHARS) {
      chunks.push(chunk)
      chunk = ''
    }
    while (line.length > MAX_CHARS) {
      chunks.push(line.slice(0, MAX_CHARS))
      line = line.slice(MAX_CHARS)
    }
    chunk += line
  }
  if (chunk.trim()) chunks.push(chunk)

  const summaries = new Set<string>()
  const tasks = new Map<string, MeetingTask>()
  for (const text of chunks) {
    const analyzed = await analyze(text)
    for (const point of analyzed.summary) {
      const key = point.toLocaleLowerCase('pt-BR')
      if (summaries.has(key)) continue
      summaries.add(key)
      result.summary.push(point)
    }
    for (const task of analyzed.tasks) {
      const key = task.text.toLocaleLowerCase('pt-BR').replace(/[.!?]+$/u, '')
      const previous = tasks.get(key)
      if (previous) {
        previous.owner ??= task.owner
        previous.due ??= task.due
      } else {
        tasks.set(key, task)
      }
    }
  }
  result.tasks = [...tasks.values()]
  return result
}

export function parseMeetingAnalysis(text: string): MeetingAnalysisContent {
  const value: unknown = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ''))
  if (!value || typeof value !== 'object' || !('summary' in value) || !('tasks' in value)) {
    throw new Error('Formato de análise inválido')
  }
  const { summary, tasks } = value
  if (!Array.isArray(summary) || !summary.every((point) => typeof point === 'string' && point.trim()) || !Array.isArray(tasks)) {
    throw new Error('Formato de análise inválido')
  }

  const optionalText = (field: unknown): string | null => {
    if (field == null) return null
    if (typeof field === 'string') return field.trim() || null
    throw new Error('Formato de análise inválido')
  }

  return {
    summary: summary.map((point: string) => point.trim()),
    tasks: tasks.map((task) => {
      if (typeof task?.text !== 'string' || !task.text.trim()) throw new Error('Formato de tarefa inválido')
      return { text: task.text.trim(), owner: optionalText(task.owner), due: optionalText(task.due) }
    })
  }
}
