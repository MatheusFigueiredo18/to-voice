import type { MeetingDetail, MeetingTask } from '../shared/types'
import { clock, falaCopyText } from './meetingText.ts'

const BRAND = 'To Voice'

export const NO_TASKS = 'Nenhuma tarefa identificada.'
export const NO_SUMMARY = 'Nenhum ponto de reunião identificado.'
export const NO_TRANSCRIPT = 'Nenhuma fala encontrada.'

export function taskDetails(task: MeetingTask): string {
  return [task.owner && `Responsável: ${task.owner}`, task.due && `Prazo: ${task.due}`].filter(Boolean).join(' · ')
}

function reportContent({ meeting, status, transcript }: MeetingDetail) {
  const analysis = meeting.analysis
  const analysisMessage =
    analysis?.status === 'pending' ? 'Análise em andamento.' :
    analysis?.status === 'error' ? 'A análise da reunião está indisponível.' :
    'Análise ainda não gerada.'
  const hasSpeech = transcript.some((item) => item.kind === 'fala')
  return {
    title: meeting.title,
    date: new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short' }).format(meeting.startedAt),
    duration: clock(meeting.durationMs),
    incomplete: status === 'done_with_gaps',
    tasks: analysis?.status === 'ready' ? analysis.tasks : [],
    summary: analysis?.status === 'ready' && analysis.summary.length
      ? analysis.summary
      : [!hasSpeech || analysis?.status === 'ready' ? NO_SUMMARY : analysisMessage],
    emptyTasks: !hasSpeech || analysis?.status === 'ready' ? NO_TASKS : analysisMessage,
    notes: meeting.notes?.trim() ?? '',
    transcript: transcript.map((item) => ({
      time: clock(item.startMs),
      text: item.kind === 'fala' ? falaCopyText(item) : item.text
    }))
  }
}

export function meetingReportText(detail: MeetingDetail): string {
  const report = reportContent(detail)
  return [
    BRAND,
    report.title,
    `${report.date} · Duração ${report.duration}`,
    ...(report.incomplete ? ['Transcrição com lacunas.'] : []),
    '',
    'Tarefas',
    ...(report.tasks.length ? report.tasks.map((task, index) => {
      const meta = taskDetails(task)
      return `${index + 1}. ${task.text}${meta ? `\n   ${meta}` : ''}`
    }) : [report.emptyTasks]),
    '',
    'O que foi falado',
    ...report.summary.map((point) => `- ${point}`),
    ...(report.notes ? ['', 'Minhas anotações', report.notes] : []),
    '',
    'Transcrição',
    ...(report.transcript.length ? report.transcript.map(({ time, text }) => `[${time}] ${text}`) : [NO_TRANSCRIPT])
  ].join('\n')
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

export function meetingReportHtml(detail: MeetingDetail, logo: string): string {
  const report = reportContent(detail)
  const tasks = report.tasks.map((task) => {
    const meta = taskDetails(task)
    return `<li>${escapeHtml(task.text)}${meta ? `<small>${escapeHtml(meta)}</small>` : ''}</li>`
  }).join('')
  const summary = report.summary.map((point) => `<li>${escapeHtml(point)}</li>`).join('')
  const transcript = report.transcript.map(({ time, text }) =>
    `<p class="speech"><time>${time}</time><span>${escapeHtml(text)}</span></p>`).join('')

  return `<!doctype html>
<html lang="pt-BR">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escapeHtml(report.title)}</title>
<style>
  @page {
    size: A4;
    margin: 17mm 19mm 19mm;
    @bottom-right { content: counter(page) " / " counter(pages); color: #52616e; font: 9pt "Segoe UI", sans-serif; }
  }
  body { margin: 0; color: #172832; font: 10.75pt/1.55 "Segoe UI", sans-serif; overflow-wrap: anywhere; }
  header { padding: 0 0 6mm; border-bottom: 2px solid #2088c7; break-inside: avoid; }
  .brand { display: flex; align-items: center; gap: 3mm; font-size: 13pt; font-weight: 700; }
  .brand img { width: 11mm; height: 11mm; object-fit: contain; }
  h1 { margin: 4mm 0 1mm; font-size: 25pt; line-height: 1.2; }
  h2 { margin: 7mm 0 2mm; font-size: 14pt; color: #155981; break-after: avoid; }
  p, ol, ul { margin: 0; }
  ol, ul { padding-left: 6mm; }
  li + li { margin-top: 1.5mm; }
  li, .speech { break-inside: avoid; }
  small, .meta, time { color: #52616e; }
  small { display: block; font-size: 9.5pt; }
  .speech { display: grid; grid-template-columns: 16mm 1fr; gap: 2mm; padding: 1.7mm 0; border-bottom: 1px solid #dbe4e6; }
  .speech span { white-space: pre-line; }
  time { font-variant-numeric: tabular-nums; font-size: 9.5pt; }
</style>
<header>
  <div class="brand"><img alt="" src="data:image/png;base64,${logo}">${BRAND}</div>
  <h1>${escapeHtml(report.title)}</h1>
  <p class="meta">${escapeHtml(report.date)} · Duração ${report.duration}${report.incomplete ? ' · Transcrição com lacunas' : ''}</p>
</header>
<section><h2>Tarefas</h2>${tasks ? `<ol>${tasks}</ol>` : `<p>${escapeHtml(report.emptyTasks)}</p>`}</section>
<section><h2>O que foi falado</h2><ul>${summary}</ul></section>
${report.notes ? `<section><h2>Minhas anotações</h2><p style="white-space:pre-line">${escapeHtml(report.notes)}</p></section>` : ''}
<section><h2>Transcrição</h2>${transcript || `<p>${NO_TRANSCRIPT}</p>`}</section>
</html>`
}
