import type { Meeting, MeetingChannel, MeetingStatus, TranscriptItem } from '../shared/types'

const MERGE_GAP_MS = 3000
const MAX_FALA_MS = 45_000
const NO_SPEECH_MAX = 0.6
const ACCIDENTAL_MS = 60_000
const NOTICE_MS = 10_000
export const LIMIT_REASON = 'Aguardando limite da Groq'

const LOST_CHANNEL_TEXT: Record<MeetingChannel, string> = {
  mic: '[microfone desconectado]',
  system: '[som do computador desconectado]'
}
const LOST_CHANNEL_NAME: Record<MeetingChannel, string> = {
  mic: 'O microfone',
  system: 'O som do computador'
}

export type NoticeAction = { label: string; action: 'dismiss' | 'keep' | 'discard' | 'open' | 'settings' | 'record' | 'insights' }

export interface Notice {
  title: string
  body: string
  secondary: NoticeAction
  primary: NoticeAction
  autoCloseMs?: number
  meetingId?: string // reunião que Manter e Descartar afetam
}

const CLOSE: NoticeAction = { label: 'Fechar', action: 'dismiss' }
const OPEN: NoticeAction = { label: 'Abrir', action: 'open' }

export function callNotice(app: string): Notice {
  return { title: 'Reunião em andamento?', body: `${app} está usando o microfone.`, secondary: { label: 'Agora não', action: 'dismiss' }, primary: { label: 'Gravar', action: 'record' }, autoCloseMs: 20_000 }
}

export function calendarNotice(title: string, start: number): Notice {
  const time = new Date(start).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  return { title, body: `Sua reunião das ${time} está começando.`, secondary: { label: 'Agora não', action: 'dismiss' }, primary: { label: 'Gravar', action: 'record' }, autoCloseMs: 60_000 }
}

export function milestoneNotice(title: string): Notice {
  return { title, body: 'Mais um marco nos seus Insights.', secondary: CLOSE, primary: { label: 'Ver Insights', action: 'insights' }, autoCloseMs: NOTICE_MS }
}

/** Whisper alucina em silêncio; o verbose_json diz a chance de não haver fala. */
export function keepSegment(noSpeechProb: number): boolean {
  return noSpeechProb <= NO_SPEECH_MAX
}

// O prompt antigo podia virar “To V” repetido ou sair deformado junto de “Spoke”.
const TO_V_FRAGMENT = /(?:^|[\s,.;:!?…])t[oô]\s+v(?:[\s,.;:!?…]+t[oô]\s+v)*[\s,.;:!?…]*$/iu
const TO_V_SPOKE_FRAGMENT = /^[\s,.;:!?…]*t[oô]\s+(?:viox|vapore)[\s,.;:!?…]+spoke[\s,.;:!?…]*$/iu

export function stripMeetingPromptLeak(text: string): string {
  if (TO_V_SPOKE_FRAGMENT.test(text)) return ''
  const fragment = TO_V_FRAGMENT.exec(text)
  if (!fragment) return text
  // Preserva o ponto final quando a alucinação veio depois de uma frase completa.
  const before = text.slice(0, fragment.index + (/^[.!?…]/u.test(fragment[0]) ? 1 : 0))
  return before.replace(/[\s,;:]+$/u, '')
}

export function buildTranscript(meeting: Meeting): TranscriptItem[] {
  const segments = meeting.parts
    .filter((p) => p.status === 'done')
    .flatMap((p) => p.segments.map((s) => ({ ...s, speaker: p.channel === 'mic' ? ('you' as const) : ('others' as const) })))
    .map((s) => ({ ...s, text: stripMeetingPromptLeak(s.text) }))
    .filter((s) => s.text)
    .sort((a, b) => a.startMs - b.startMs)

  const falas: Extract<TranscriptItem, { kind: 'fala' }>[] = []
  for (const s of segments) {
    const last = falas[falas.length - 1]
    const joins =
      last?.speaker === s.speaker &&
      s.startMs - last.endMs < MERGE_GAP_MS &&
      last.endMs - last.startMs < MAX_FALA_MS
    if (joins) {
      last.text += ` ${s.text}`
      last.endMs = Math.max(last.endMs, s.endMs)
    } else {
      falas.push({ kind: 'fala', id: `f${falas.length}`, speaker: s.speaker, startMs: s.startMs, endMs: s.endMs, text: s.text })
    }
  }

  const partGaps = meeting.parts
    .filter((p) => p.status === 'pending' || p.status === 'recording' || p.status === 'failed')
    .map((p) => ({
      startMs: p.startMs,
      text: p.status === 'failed' ? '[trecho que não pôde ser transcrito]' : '[trecho ainda não transcrito]'
    }))
  const lostGaps = meeting.lostChannels.map((l) => ({ startMs: l.atMs, text: LOST_CHANNEL_TEXT[l.channel] }))
  const gaps = [...partGaps, ...lostGaps].map((g, i): TranscriptItem => ({ kind: 'gap', id: `g${i}`, ...g }))

  return [...falas, ...gaps].sort((a, b) => a.startMs - b.startMs)
}

export function meetingStatus(meeting: Meeting): MeetingStatus {
  if (!meeting.stopped) return 'recording'
  if (meeting.parts.some((p) => p.status === 'pending' || p.status === 'recording')) {
    return meeting.waitingReason ? 'waiting' : 'transcribing'
  }
  return meeting.lostChannels.length > 0 || meeting.parts.some((p) => p.status === 'failed') ? 'done_with_gaps' : 'done'
}

export function clock(ms: number): string {
  const total = Math.floor(ms / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = String(Math.floor(total / 60) % 60).padStart(2, '0')
  const seconds = String(total % 60).padStart(2, '0')
  return (hours ? [hours, minutes, seconds] : [minutes, seconds]).join(':')
}

export function falaCopyText(fala: Extract<TranscriptItem, { kind: 'fala' }>): string {
  return `${fala.speaker === 'you' ? 'Você' : 'Outros'}: ${fala.text}`
}

export function recordingNotice(meeting: Meeting): 'accidental' | 'saved' | 'saved_with_failure' {
  if (meeting.durationMs < ACCIDENTAL_MS) return 'accidental'
  return meeting.lostChannels.length > 0 ? 'saved_with_failure' : 'saved'
}

function lostChannelsText(meeting: Meeting): string[] {
  return meeting.lostChannels.map(({ channel, atMs }) => {
    const total = Math.floor(atMs / 1000)
    const clock = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    return `${LOST_CHANNEL_NAME[channel]} desconectou aos ${clock}.`
  })
}

export function stoppedNotice(meeting: Meeting): Notice {
  const kind = recordingNotice(meeting)
  if (kind === 'accidental') {
    return {
      title: 'Começou sem querer?',
      body: 'Apenas alguns segundos foram gravados. Mantenha esta reunião ou descarte-a.',
      secondary: { label: 'Descartar', action: 'discard' },
      primary: { label: 'Manter', action: 'keep' },
      meetingId: meeting.id
    }
  }
  if (kind === 'saved_with_failure') {
    return { title: 'Reunião gravada com falha', body: lostChannelsText(meeting).join(' '), secondary: CLOSE, primary: OPEN }
  }
  const minutes = Math.round(meeting.durationMs / 60_000)
  return {
    title: 'Reunião gravada',
    body: `${minutes} min ${minutes === 1 ? 'gravado' : 'gravados'}. A transcrição já começou.`,
    secondary: CLOSE,
    primary: OPEN,
    autoCloseMs: NOTICE_MS
  }
}

export function failedNotice(message: string): Notice {
  return {
    title: 'Não foi possível gravar',
    body: message,
    secondary: CLOSE,
    primary: { label: 'Configurações', action: 'settings' }
  }
}

/** null enquanto a transcrição anda; esperar o limite da Groq não é parar. */
export function transcriptionNotice(meeting: Meeting): Notice | null {
  const status = meetingStatus(meeting)
  if (status === 'done') {
    return { title: 'Transcrição pronta', body: meeting.title, secondary: CLOSE, primary: OPEN, autoCloseMs: NOTICE_MS }
  }
  const stalled = status === 'waiting' && meeting.waitingReason !== LIMIT_REASON
  if (status !== 'done_with_gaps' && !stalled) return null
  const failedParts = meeting.parts.some((p) => p.status === 'failed') ? ['Alguns trechos não puderam ser transcritos.'] : []
  const body = stalled ? meeting.waitingReason! : [...lostChannelsText(meeting), ...failedParts].join(' ')
  return { title: 'Transcrição incompleta', body, secondary: CLOSE, primary: OPEN }
}

export function saveFailedNotice(): Notice {
  return {
    title: 'Gravação interrompida',
    body: 'A gravação parou antes da hora. O que foi salvo continua na reunião.',
    secondary: CLOSE,
    primary: OPEN
  }
}
