import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  AudioPayload,
  BarState,
  CalendarState,
  McpClient,
  McpInfo,
  DictionaryEntry,
  HistoryItem,
  Insights,
  Note,
  MeetingBarState,
  MeetingChannel,
  MeetingChunk,
  MeetingDetail,
  MeetingSummary,
  Settings,
  Snippet,
  StartPayload,
  Transform,
  VoiceProfile
} from '../shared/types'
import type { Notice, NoticeAction } from '../main/meetingText'

function on<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  // configurações
  getSettings: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: Partial<Settings>): Promise<Settings> =>
    ipcRenderer.invoke('settings:set', patch),
  onSettings: (cb: (s: Settings) => void) => on('settings:changed', cb),
  hasApiKey: (): Promise<boolean> => ipcRenderer.invoke('apiKey:has'),
  setApiKey: (key: string): Promise<boolean> => ipcRenderer.invoke('apiKey:set', key),
  recordHotkey: (): Promise<{ combo: number[]; label: string }> =>
    ipcRenderer.invoke('hotkey:record'),
  cancelRecordHotkey: (): Promise<void> => ipcRenderer.invoke('hotkey:cancelRecord'),
  hotkeyLabel: (combo: number[]): Promise<string> => ipcRenderer.invoke('hotkey:label', combo),
  version: (): Promise<string> => ipcRenderer.invoke('app:version'),

  // dados
  listHistory: (): Promise<HistoryItem[]> => ipcRenderer.invoke('history:list'),
  deleteHistory: (id: string): Promise<void> => ipcRenderer.invoke('history:delete', id),
  clearHistory: (): Promise<void> => ipcRenderer.invoke('history:clear'),
  retryHistory: (id: string): Promise<string | null> => ipcRenderer.invoke('history:retry', id),
  onHistoryAdded: (cb: (item: HistoryItem) => void) => on('history:added', cb),
  listDictionary: (): Promise<DictionaryEntry[]> => ipcRenderer.invoke('dictionary:list'),
  addDictionary: (e: Omit<DictionaryEntry, 'id'>): Promise<DictionaryEntry> =>
    ipcRenderer.invoke('dictionary:add', e),
  updateDictionary: (
    id: string,
    patch: Partial<Pick<DictionaryEntry, 'phrase' | 'variants'>>
  ): Promise<DictionaryEntry | null> => ipcRenderer.invoke('dictionary:update', id, patch),
  deleteDictionary: (id: string): Promise<void> => ipcRenderer.invoke('dictionary:delete', id),
  onDictionaryChanged: (cb: () => void) => on('dictionary:changed', cb),
  listSnippets: (): Promise<Snippet[]> => ipcRenderer.invoke('snippets:list'),
  saveSnippet: (s: Omit<Snippet, 'id'> & { id?: string }): Promise<Snippet> =>
    ipcRenderer.invoke('snippets:save', s),
  deleteSnippet: (id: string): Promise<void> => ipcRenderer.invoke('snippets:delete', id),
  listTransforms: (): Promise<Transform[]> => ipcRenderer.invoke('transforms:list'),
  saveTransform: (t: Omit<Transform, 'id'> & { id?: string }): Promise<Transform> => ipcRenderer.invoke('transforms:save', t),
  deleteTransform: (id: string): Promise<void> => ipcRenderer.invoke('transforms:delete', id),
  resetTransforms: (): Promise<Transform[]> => ipcRenderer.invoke('transforms:reset'),
  getInsights: (): Promise<Insights> => ipcRenderer.invoke('insights:get'),
  createVoiceProfile: (): Promise<VoiceProfile> => ipcRenderer.invoke('insights:voiceProfile'),
  copyInsightsImage: (area: { x: number; y: number; width: number; height: number }): Promise<void> =>
    ipcRenderer.invoke('insights:copyImage', area),
  onNavigate: (cb: (page: string) => void) => on('hub:navigate', cb),

  // notas
  listNotes: (): Promise<Note[]> => ipcRenderer.invoke('notes:list'),
  createNote: (): Promise<Note> => ipcRenderer.invoke('notes:create'),
  saveNote: (id: string, patch: Partial<Pick<Note, 'title' | 'content' | 'pinned'>>): Promise<void> =>
    ipcRenderer.invoke('notes:save', id, patch),
  deleteNote: (id: string): Promise<void> => ipcRenderer.invoke('notes:delete', id),
  transformNote: (text: string, instruction: string): Promise<string> =>
    ipcRenderer.invoke('notes:transform', text, instruction),
  onNotesChanged: (cb: () => void) => on('notes:changed', cb),
  onNoteOpen: (cb: (id: string) => void) => on('notes:open', cb),
  openNoteWindow: (id: string): Promise<void> => ipcRenderer.invoke('notes:openWindow', id),

  // barra flutuante
  onBarState: (cb: (s: BarState) => void) => on('bar:state', cb),
  barHover: (over: boolean): void => ipcRenderer.send('bar:hover', over),
  barAction: (action: 'start' | 'stop' | 'cancel' | 'startMeeting' | 'stopMeeting'): void => ipcRenderer.send('bar:action', action),
  onBarMoved: (cb: () => void) => on('bar:moved', cb),
  onAudioWarm: (cb: () => void) => on('audio:warm', cb),
  onDictationStart: (cb: (p: StartPayload) => void) => on('dictation:start', cb),
  onDictationStop: (cb: () => void) => on('dictation:stop', cb),
  onDictationCancel: (cb: () => void) => on('dictation:cancel', cb),
  sendAudio: (p: AudioPayload): Promise<void> => ipcRenderer.invoke('dictation:audio', p),
  micError: (message: string): void => ipcRenderer.send('dictation:micError', message),

  // gravação de reunião
  onMeetingBar: (cb: (s: MeetingBarState) => void) => on('bar:meeting', cb),
  onMeetingStart: (cb: (p: { id: string; micDeviceId: string }) => void) => on('meeting:start', cb),
  onMeetingStop: (cb: () => void) => on('meeting:stop', cb),
  meetingStarted: (): void => ipcRenderer.send('meeting:started'),
  meetingFailed: (message: string): void => ipcRenderer.send('meeting:failed', message),
  meetingStopped: (): void => ipcRenderer.send('meeting:stopped'),
  meetingChannelLost: (lost: { id: string; channel: MeetingChannel; atMs: number }): void =>
    ipcRenderer.send('meeting:channelLost', lost),
  meetingChunk: (chunk: MeetingChunk): Promise<void> => ipcRenderer.invoke('meeting:chunk', chunk),
  meetingPartEnd: (p: { id: string; channel: MeetingChannel; index: number; durationMs: number; peak: number }): Promise<void> =>
    ipcRenderer.invoke('meeting:partEnd', p),

  // página Reuniões
  listMeetings: (): Promise<MeetingSummary[]> => ipcRenderer.invoke('meetings:list'),
  getMeeting: (id: string): Promise<MeetingDetail | null> => ipcRenderer.invoke('meetings:get', id),
  renameMeeting: (id: string, title: string): Promise<void> => ipcRenderer.invoke('meetings:rename', id, title),
  setMeetingFolder: (id: string, folder: string): Promise<void> => ipcRenderer.invoke('meetings:setFolder', id, folder),
  setMeetingNotes: (id: string, notes: string): Promise<void> => ipcRenderer.invoke('meetings:setNotes', id, notes),
  setMeetingTaskDone: (id: string, index: number, done: boolean): Promise<void> =>
    ipcRenderer.invoke('meetings:setTaskDone', id, index, done),
  askMeetings: (question: string, id: string | null, history: { question: string; answer: string }[]): Promise<string> =>
    ipcRenderer.invoke('meetings:ask', question, id, history),
  deleteMeeting: (id: string): Promise<void> => ipcRenderer.invoke('meetings:delete', id),
  analyzeMeeting: (id: string): Promise<void> => ipcRenderer.invoke('meetings:analyze', id),
  copyMeetingReport: (id: string): Promise<void> => ipcRenderer.invoke('meetings:copyReport', id),
  exportMeetingPdf: (id: string): Promise<boolean> => ipcRenderer.invoke('meetings:exportPdf', id),
  retryMeetings: (): Promise<void> => ipcRenderer.invoke('meetings:retry'),
  toggleMeeting: (): Promise<void> => ipcRenderer.invoke('meetings:toggle'),
  meetingPhase: (): Promise<'idle' | 'starting' | 'recording' | 'stopping'> => ipcRenderer.invoke('meetings:phase'),
  onMeetingsChanged: (cb: () => void) => on('meetings:changed', cb),

  // agenda, MCP e dados
  getCalendar: (): Promise<CalendarState> => ipcRenderer.invoke('calendar:get'),
  setCalendar: (url: string): Promise<void> => ipcRenderer.invoke('calendar:set', url),
  onCalendarChanged: (cb: () => void) => on('calendar:changed', cb),
  getMcp: (): Promise<McpInfo> => ipcRenderer.invoke('mcp:get'),
  setMcp: (client: McpClient, on: boolean): Promise<McpInfo> => ipcRenderer.invoke('mcp:set', client, on),
  exportData: (): Promise<boolean> => ipcRenderer.invoke('data:export'),
  importData: (): Promise<{ dictionary: number; snippets: number } | null> => ipcRenderer.invoke('data:import'),
  resetSettings: (): Promise<Settings> => ipcRenderer.invoke('settings:reset'),

  // janelinha de aviso
  onNotice: (cb: (n: Notice | null) => void) => on('notice:show', cb),
  noticeReady: (): void => ipcRenderer.send('notice:ready'),
  noticeAction: (action: NoticeAction['action'] | 'close'): void => ipcRenderer.send('notice:action', action)
}

export type ToVoiceApi = typeof api

contextBridge.exposeInMainWorld('toVoice', api)
