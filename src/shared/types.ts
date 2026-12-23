export type Style = 'neutral' | 'formal' | 'casual' | 'very_casual' | 'excited'
export type StyleContext = 'personal' | 'work' | 'email' | 'other'
export type AppCategory = StyleContext | 'ai' | 'docs'
/** Quanto a IA pode mexer no ditado; 'none' cola as palavras exatas. */
export type Cleanup = 'none' | 'light' | 'medium' | 'high'
export type Theme = 'system' | 'light' | 'dark'

export interface Settings {
  language: string // 'auto' ou código ISO-639-1 (pt, en, es...)
  transcriptionModel: string
  cleanup: Cleanup
  formattingModel: string
  styles: Record<StyleContext, Style>
  hotkey: number[] // keycodes do uiohook (lado esquerdo normalizado)
  handsFreeHotkey: number[] // [] = toque duplo no atalho principal
  meetingHotkey: number[] // [] = sem atalho
  notesHotkey: number[] // [] = sem atalho
  soundsEnabled: boolean
  micDeviceId: string // '' = padrão do sistema
  openAtLogin: boolean
  showBar: boolean
  /** Observa o campo depois do ditado e põe no dicionário as palavras corrigidas à mão. */
  autoLearn: boolean
  onboardingDone: boolean
  theme: Theme
  userName: string
  transformsEnabled: boolean
  autoTransformId: string // '' = nenhuma depois do ditado
  zoom: number // tamanho do hub; 1 = normal
  muteWhileDictating: boolean
  pressEnterCommand: boolean // "aperte enter" no fim do ditado
  creatorMode: boolean // mostra "Ditando com To Voice" na barra
  emailSignature: string // '' = sem assinatura
  notesOpen: 'last' | 'pinned' | 'new'
  hideFromCapture: boolean
  externalLinks: boolean // tovoice://ditar e afins
  milestones: boolean
  typingReminder: boolean
  detectMeetings: 'off' | 'ask' | 'start'
  autoEndMeeting: boolean
  meetingMaxMinutes: number
  openSummary: boolean
  calendarNotice: number // minutos antes; -1 = nunca
  variableRecognition: boolean
  fileTagging: boolean
}

export interface CalendarEvent {
  id: string
  title: string
  start: number
  end: number
  url?: string // link da chamada
}

export interface CalendarState {
  connected: boolean
  error: string | null
  events: CalendarEvent[]
}

/** Apps em que o To Voice sabe se adicionar sozinho. */
export type McpClient = 'claude' | 'cursor'
export type McpStatus = 'missing' | 'available' | 'added'

export interface McpInfo {
  clients: Record<McpClient, McpStatus>
  claudeCode: string
  codex: string
  json: string
}

export interface Transform {
  id: string
  name: string
  prompt: string
  hotkey: number[] // [] = sem atalho
}

export interface DayStats {
  words: number
  ms: number
  count: number
}

/** Somatório próprio: apagar ou estourar o histórico não zera os Insights. */
export interface Stats {
  days: Record<string, DayStats>
  apps: Record<string, number>
  categories: Partial<Record<AppCategory, number>>
}

export interface VoiceProfile {
  title: string
  description: string
  traits: string[]
  catchphrase: string | null
  createdAt: number
}

export interface Insights {
  stats: Stats
  voiceProfile: VoiceProfile | null
}

export interface HistoryItem {
  id: string
  timestamp: number
  rawText: string
  finalText: string
  durationMs: number
  latencyMs: number
  words: number
  mode: DictationMode
  status: 'ok' | 'error'
  error?: string
  app?: string // processo que recebeu o texto
  category?: AppCategory
  retryAudio?: string // caminho do áudio guardado para "Tentar de novo"
}

export interface DictionaryEntry {
  id: string
  phrase: string // grafia correta
  /** Como o Whisper costuma escrever o termo (ex.: "Spock" para "Spoke"); cada uma vira `phrase`. */
  variants?: string[]
  /** Legado (até 0.3.1): uma única variante. O store migra para `variants` ao abrir. */
  replaceFrom?: string
  /** 'auto' = aprendido observando uma correção feita à mão depois do ditado. */
  source?: 'manual' | 'auto'
  createdAt?: number
  learning?: LearningRecord[]
}

/** Correção vista no campo de texto: o To Voice colou `from` e a pessoa trocou por `to`. */
export interface LearnedCorrection {
  from: string
  to: string
}

export interface LearningRecord extends LearnedCorrection {
  timestamp: number
  undone?: true
}

export interface Note {
  id: string
  title: string
  content: string
  pinned: boolean
  createdAt: number
  modifiedAt: number
}

export interface Snippet {
  id: string
  trigger: string // frase falada
  text: string // texto expandido
}

export type DictationMode = 'ptt' | 'handsfree'

export type BarState =
  | { kind: 'idle' }
  | { kind: 'listening'; mode: DictationMode }
  | { kind: 'processing' }
  | { kind: 'message'; tone: 'error' | 'info'; text: string }

export interface StartPayload {
  micDeviceId: string
  sounds: boolean
  creator: boolean
}

export interface AudioPayload {
  audio: ArrayBuffer
  mimeType: string
  durationMs: number
  peak: number // 0..1, maior nível RMS observado
}

export type MeetingChannel = 'mic' | 'system'
export type PartStatus = 'recording' | 'pending' | 'done' | 'skipped' | 'failed'
export type MeetingStatus = 'recording' | 'transcribing' | 'waiting' | 'done' | 'done_with_gaps'

/** Tempos relativos ao início da reunião. */
export interface Segment {
  startMs: number
  endMs: number
  text: string
}

export interface MeetingPart {
  channel: MeetingChannel
  index: number
  startMs: number
  durationMs: number
  peak: number
  status: PartStatus
  attempts: number
  segments: Segment[]
}

export type TranscriptItem =
  | { kind: 'fala'; id: string; speaker: 'you' | 'others'; startMs: number; endMs: number; text: string }
  | { kind: 'gap'; id: string; startMs: number; text: string }

export interface MeetingTask {
  text: string
  owner: string | null
  due: string | null
  done?: boolean
}

export interface MeetingAnalysisContent {
  summary: string[]
  tasks: MeetingTask[]
}

export type MeetingAnalysis =
  | { status: 'pending' }
  | { status: 'error'; message: string }
  | ({ status: 'ready' } & MeetingAnalysisContent)

export interface Meeting {
  id: string
  title: string
  startedAt: number
  durationMs: number
  stopped: boolean
  waitingReason: string | null
  analysis?: MeetingAnalysis
  folder?: string
  notes?: string // anotações de quem gravou
  parts: MeetingPart[]
  lostChannels: { channel: MeetingChannel; atMs: number }[]
}

export interface MeetingChunk {
  id: string
  channel: MeetingChannel
  index: number
  startMs: number
  data: ArrayBuffer
}

export interface MeetingBarState {
  active: boolean
  startedAt: number
  alert: string | null
}

export interface MeetingDetail {
  meeting: Meeting
  status: MeetingStatus
  transcript: TranscriptItem[]
}

export interface MeetingSummary {
  id: string
  title: string
  startedAt: number
  durationMs: number
  status: MeetingStatus
  analysisStatus?: MeetingAnalysis['status']
  folder?: string
  summary: string[]
  openTasks: number
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'pt',
  transcriptionModel: 'whisper-large-v3-turbo',
  cleanup: 'light',
  formattingModel: 'openai/gpt-oss-20b',
  styles: { personal: 'neutral', work: 'neutral', email: 'neutral', other: 'neutral' },
  hotkey: [29, 3675], // Ctrl + Win
  handsFreeHotkey: [],
  meetingHotkey: [],
  notesHotkey: [],
  soundsEnabled: true,
  micDeviceId: '',
  openAtLogin: true,
  showBar: true,
  autoLearn: true,
  onboardingDone: false,
  theme: 'system',
  userName: '',
  transformsEnabled: false,
  autoTransformId: '',
  zoom: 1,
  muteWhileDictating: false,
  pressEnterCommand: false,
  creatorMode: false,
  emailSignature: '',
  notesOpen: 'last',
  hideFromCapture: false,
  externalLinks: false,
  milestones: true,
  typingReminder: false,
  detectMeetings: 'ask',
  autoEndMeeting: false,
  meetingMaxMinutes: 240,
  openSummary: false,
  calendarNotice: 1,
  variableRecognition: true,
  fileTagging: true
}
