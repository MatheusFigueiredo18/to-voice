import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  screen,
  session,
  shell,
  Tray
} from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { getStore } from './store'
import { HotkeyManager, REPLAY_MS, comboAccelerator, comboLabel, sameCombo, typesCharacter } from './hotkeys'
import { AudioHelper } from './audioHelper'
import { calendarUrl, dueEvent, parseCalendar } from './calendar'
import { ideContext, spokenIdentifiers, tagFiles } from './ide'
import { clientStatus, configFile, manualSetup, updateConfig, type McpServer } from './mcpSetup'
import { callApp, MeetingDetector } from './meetingDetector'
import { exportData, parseImport } from './transfer'
import { copySelection, pasteText, pressEnter } from './paste'
import { analyzeMeetingText, askMeetings, describeVoice, formatText, GroqError, testApiKey, transcribe, transcribeSegments, transformText } from './groq'
import { ForegroundWindow, isNoTextWindow } from './foreground'
import { appCategory, styleContext } from './appContext'
import { meetingContext } from './meetingAsk'
import { FieldReader } from './textField'
import { CorrectionWatcher } from './correctionWatcher'
import { DictationState } from './dictationState'
import { MeetingStore } from './meetings'
import { MeetingQueue } from './meetingQueue'
import { analyzeTranscript } from './meetingAnalysis'
import { meetingReportHtml, meetingReportText } from './meetingReport'
import {
  buildTranscript,
  calendarNotice,
  callNotice,
  failedNotice,
  meetingStatus,
  milestoneNotice,
  recordingNotice,
  saveFailedNotice,
  stoppedNotice,
  transcriptionNotice,
  type Notice,
  type NoticeAction
} from './meetingText'
import { QuotaLedger, type QuotaEntry } from './quota'
import {
  applyReplacements,
  applySnippets,
  countWords,
  isLikelyHallucination,
  stripPromptLeak,
  takeEnterCommand,
  whisperPrompt
} from './textProcessing'
import { restoreTransparency, stopRestoring, WM_DWMCOMPOSITIONCHANGED } from './transparency'
import { milestone, streaks } from '../shared/stats'
import { DEFAULT_SETTINGS } from '../shared/types'
import type {
  AppCategory,
  AudioPayload,
  BarState,
  CalendarEvent,
  CalendarState,
  DictationMode,
  DictionaryEntry,
  McpClient,
  McpInfo,
  Meeting,
  MeetingChannel,
  MeetingChunk,
  MeetingDetail,
  MeetingSummary,
  Settings,
  Snippet,
  Transform
} from '../shared/types'

const BAR_WIDTH = 340
const BAR_HEIGHT = 120
const NOTICE_WIDTH = 420
const NOTICE_HEIGHT = 170
const MIN_AUDIO_MS = 350
const MAX_DICTATION_MS = 6 * 60_000
const MEETING_ALERT_MS = 2 * 3_600_000
const MEETING_WARN_MS = 5 * 60_000
const FOLLOW_MS = 200
const MUTE_DELAY_MS = 350 // deixa o som de início tocar
const CALL_POLL_MS = 5_000
const CALENDAR_REFRESH_MS = 10 * 60_000
const CALENDAR_MAX_CHARS = 10_000_000
const LINK_SCHEME = 'tovoice'
const MEETING_TRANSITION_MS = 20_000

let bar: BrowserWindow | null = null
let hub: BrowserWindow | null = null
let notesWin: BrowserWindow | null = null
let tray: Tray | null = null
let hotkeys: HotkeyManager
let quitting = false

const dictation = new DictationState()
let lastText = ''
let claimedHotkey: string | null = null
let claimedExtras: (string | null)[] = []

const store = getStore()
let audioQueue: Promise<void> = Promise.resolve()
const foreground = new ForegroundWindow()
const audioHelper = new AudioHelper()
const callDetector = new MeetingDetector()
const fieldReader = new FieldReader(app.getPath('userData'))
const watcher = new CorrectionWatcher({
  read: () => fieldReader.read(),
  onLearn: (corrections) => {
    const learned: string[] = []
    for (const c of corrections) {
      const outcome = store.learn(c)
      if (outcome.kind === 'added' || outcome.kind === 'variant') {
        learned.push(`${c.from} → ${c.to}`)
      }
    }
    broadcast('dictionary:changed')
    if (learned.length > 0 && !dictation.busy) {
      flashMessage(`Dicionário: ${learned[0]}`, 'info')
    }
  }
})

let barState: BarState = { kind: 'idle' }
let meetingPhase: 'idle' | 'starting' | 'recording' | 'stopping' = 'idle'
let activeMeeting: {
  id: string
  startedAt: number
  alert: string | null
  saveFailed: boolean
  timers: NodeJS.Timeout[]
} | null = null

let noticeWin: BrowserWindow | null = null
let noticeTimer: NodeJS.Timeout | undefined
const notices: Notice[] = [] // o primeiro é o que está na tela
const awaitingTranscription = new Set<string>() // cada reunião avisa uma vez só

const meetings = new MeetingStore(join(app.getPath('userData'), 'meetings'))
const scheduledAnalyses = new Map<string, AbortController>()
let analysisQueue: Promise<void> = Promise.resolve()
const quotaFile = join(app.getPath('userData'), 'quota.json')
const quota = new QuotaLedger(readQuota(), saveQuota)
const queue = new MeetingQueue({
  store: meetings,
  quota,
  transcribe: (id, part) => {
    const apiKey = store.getApiKey()
    if (!apiKey) throw new GroqError('Chave da Groq não configurada')
    const file = readFileSync(meetings.partPath(id, part.channel, part.index))
    return transcribeSegments({
      apiKey,
      audio: file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer,
      mimeType: 'audio/webm',
      model: store.settings.transcriptionModel,
      language: store.settings.language
    })
  },
  fixText: (text) => applyReplacements(text, store.dictionary),
  isDictating: () => dictation.busy,
  onChange: (id) => {
    broadcast('meetings:changed')
    noticeTranscription(id)
    scheduleMeetingAnalysis(id)
  }
})

function rendererUrl(page: 'bar' | 'hub' | 'notice'): { url?: string; file?: string } {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && dev) return { url: `${dev}/${page}.html` }
  return { file: join(__dirname, `../renderer/${page}.html`) }
}

function load(win: BrowserWindow, page: 'bar' | 'hub' | 'notice', hash = ''): void {
  const target = rendererUrl(page)
  if (target.url) void win.loadURL(target.url + (hash ? `#${hash}` : ''))
  else void win.loadFile(target.file!, hash ? { hash } : undefined)
}

function iconPath(name: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'app.asar', 'resources', name)
    : join(__dirname, '../../resources', name)
}

// ---------------------------------------------------------------- janelas

let barDisplay = 0

function positionBar(display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())): void {
  if (!bar) return
  const { x, y, width, height } = display.workArea
  const bounds = {
    x: Math.round(x + (width - BAR_WIDTH) / 2),
    y: Math.round(y + height - BAR_HEIGHT),
    width: BAR_WIDTH,
    height: BAR_HEIGHT
  }
  bar.setBounds(bounds)
  if (display.id === barDisplay) return
  bar.setBounds(bounds) // entre telas de escala diferente, a primeira chamada usa a escala antiga
  barDisplay = display.id
  bar.setIgnoreMouseEvents(true, { forward: true })
  bar.webContents.send('bar:moved')
}

/** A barra mora na tela em que o mouse está. */
function followCursor(): void {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  if (display.id !== barDisplay) positionBar(display)
}

function createBar(): void {
  bar = new BrowserWindow({
    width: BAR_WIDTH,
    height: BAR_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    type: 'toolbar',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      backgroundThrottling: false,
      sandbox: true
    }
  })
  bar.setAlwaysOnTop(true, 'screen-saver')
  bar.setIgnoreMouseEvents(true, { forward: true })
  bar.webContents.on('render-process-gone', onBarCrashed)
  bar.hookWindowMessage(WM_DWMCOMPOSITIONCHANGED, () => restoreTransparency([bar, noticeWin]))
  positionBar()
  bar.setContentProtection(store.settings.hideFromCapture)
  load(bar, 'bar')
  bar.once('ready-to-show', () => {
    if (store.settings.showBar) bar?.showInactive()
  })
}

const TITLE_BAR_HEIGHT = 48 // igual a --titlebar em hub.css

/** Transparente: os botões do Windows ficam sobre a moldura da própria página. */
function titleBarOverlay(): { color: string; symbolColor: string; height: number } {
  return { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#e9e8e1' : '#1a1a1a', height: TITLE_BAR_HEIGHT }
}

/** Mesma cor de --frame em hub.css, para a janela não piscar ao abrir. */
const frameColor = (): string => (nativeTheme.shouldUseDarkColors ? '#202020' : '#f5f4f0')

function openHub(page?: string): void {
  if (hub && !hub.isDestroyed()) {
    if (page) hub.webContents.send('hub:navigate', page)
    hub.show()
    hub.focus()
    return
  }
  hub = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 860,
    minHeight: 580,
    show: false,
    title: 'To Voice',
    icon: iconPath('icon.png'),
    backgroundColor: frameColor(),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true
    }
  })
  hub.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      hub?.hide()
    }
  })
  hub.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  load(hub, 'hub', page)
  hub.once('ready-to-show', () => hub?.show())
}

/** undefined = continuar na nota em que parou. */
function preferredNote(): string | undefined {
  if (store.settings.notesOpen === 'new') {
    const { id } = store.createNote()
    broadcast('notes:changed')
    return id
  }
  if (store.settings.notesOpen === 'last') return undefined
  return store.notes.filter((n) => n.pinned).sort((a, b) => b.modifiedAt - a.modifiedAt)[0]?.id
}

/** Janela rápida de notas: a mesma página do hub, só com o editor. */
function openNotesWindow(noteId = preferredNote()): void {
  if (notesWin && !notesWin.isDestroyed()) {
    if (noteId) notesWin.webContents.send('notes:open', noteId)
    notesWin.show()
    notesWin.focus()
    return
  }
  notesWin = new BrowserWindow({
    width: 560,
    height: 480,
    minWidth: 420,
    minHeight: 320,
    show: false,
    title: 'To Voice Notas',
    icon: iconPath('icon.png'),
    backgroundColor: frameColor(),
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true
    }
  })
  notesWin.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      notesWin?.hide()
    }
  })
  notesWin.setContentProtection(store.settings.hideFromCapture)
  load(notesWin, 'hub', noteId ? `quick/${noteId}` : 'quick')
  notesWin.once('ready-to-show', () => notesWin?.show())
}

function toggleNotesWindow(): void {
  if (notesWin?.isVisible() && notesWin.isFocused()) notesWin.hide()
  else openNotesWindow()
}

function saveDictationToNote(text: string): void {
  const note = store.createNote(text)
  broadcast('notes:changed')
  openNotesWindow(note.id)
}

function setBarState(state: BarState): void {
  const wasIdle = barState.kind === 'idle'
  barState = state
  bar?.webContents.send('bar:state', state)
  if (!bar) return
  const visible = store.settings.showBar || state.kind !== 'idle' || meetingPhase === 'recording'
  if (wasIdle && state.kind !== 'idle') {
    positionBar()
    bar.moveTop() // janelas em tela cheia podem ter passado por cima
  }
  if (visible && !bar.isVisible()) {
    bar.showInactive()
  } else if (!visible && bar.isVisible()) {
    bar.hide()
  }
}

function flashMessage(text: string, tone: 'error' | 'info' = 'error'): void {
  if (dictation.current) return // a gravação em andamento tem prioridade; o erro fica no histórico
  setBarState({ kind: 'message', tone, text })
  setTimeout(() => {
    if (barState.kind === 'message') setBarState(dictation.barState())
  }, 3200)
}

function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of [hub, bar, notesWin]) {
    if (w && !w.isDestroyed()) w.webContents.send(channel, ...args)
  }
}

// ---------------------------------------------------------------- ditado

function startDictation(mode: DictationMode): void {
  if (dictation.current) return
  watcher.finish()
  if (!store.getApiKey()) {
    hotkeys.reset()
    flashMessage('Configure sua chave da Groq')
    openHub('settings')
    return
  }
  dictation.begin({ mode, startedAt: Date.now(), maxTimer: setTimeout(() => stopDictation(), MAX_DICTATION_MS) })
  setBarState(dictation.barState())
  bar?.webContents.send('dictation:start', {
    micDeviceId: store.settings.micDeviceId,
    sounds: store.settings.soundsEnabled,
    creator: store.settings.creatorMode
  })
  const session = dictation.current
  if (store.settings.muteWhileDictating) {
    setTimeout(() => {
      // numa reunião gravada, silenciar tiraria a voz dos outros da gravação
      if (session && dictation.current === session && meetingPhase === 'idle') audioHelper.mute()
    }, MUTE_DELAY_MS)
  }
}

function lockHandsFree(): void {
  if (!dictation.current) return
  dictation.current.mode = 'handsfree'
  setBarState(dictation.barState())
}

function stopDictation(): void {
  if (!dictation.current) return
  clearTimeout(dictation.current.maxTimer)
  dictation.stop()
  audioHelper.restore()
  setBarState(dictation.barState())
  bar?.webContents.send('dictation:stop')
  hotkeys.reset()
}

function cancelDictation(): void {
  if (!dictation.current) return
  clearTimeout(dictation.current.maxTimer)
  dictation.cancel()
  audioHelper.restore()
  bar?.webContents.send('dictation:cancel')
  hotkeys.reset()
  setBarState(dictation.barState())
}

async function transcribeDictation(
  apiKey: string,
  audio: ArrayBuffer,
  mimeType: string,
  durationMs: number
): Promise<string> {
  const raw = stripPromptLeak(
    await transcribe({
      apiKey,
      audio,
      mimeType,
      model: store.settings.transcriptionModel,
      language: store.settings.language,
      prompt: whisperPrompt(store.dictionary)
    }),
    store.dictionary
  )
  quota.record(durationMs / 1000, Date.now())
  return raw
}

async function polishDictation(apiKey: string, raw: string, category: AppCategory = 'other', identifiers: string[] = []): Promise<string> {
  const s = store.settings
  let text = applySnippets(raw, store.snippets)
  if (s.cleanup !== 'none' && countWords(text) > 2) {
    try {
      text = await formatText({
        apiKey,
        model: s.formattingModel,
        text,
        style: s.styles[styleContext(category)],
        cleanup: s.cleanup,
        dictionary: store.dictionary,
        identifiers
      })
    } catch (err) {
      console.warn('[format] falhou, usando texto bruto', err)
    }
  }
  const auto = s.transformsEnabled && store.transforms.find((t) => t.id === s.autoTransformId)
  if (auto && countWords(text) > 2) {
    try {
      text = await transformText({ apiKey, model: s.formattingModel, text, instruction: auto.prompt })
    } catch (err) {
      console.warn('[transform] falhou, colando sem a transformação', err)
    }
  }
  return applyReplacements(text, store.dictionary).trim()
}

function progress(): { words: number; streak: number } {
  const { days } = store.insights.stats
  return { words: Object.values(days).reduce((n, d) => n + d.words, 0), streak: streaks(days).current }
}

async function handleAudio(payload: AudioPayload, receivedAt: number): Promise<void> {
  const session = dictation.take()
  if (!session) return
  const t0 = Date.now()
  const apiKey = store.getApiKey()

  try {
    if (payload.durationMs < MIN_AUDIO_MS) {
      // toque curto some calado; microfone que abriu tarde perdeu fala e precisa avisar
      if (receivedAt - session.startedAt - payload.durationMs > 1500) flashMessage('O microfone demorou a abrir. Dite de novo')
      return
    }
    if (!apiKey) return
    if (payload.peak < 0.012) {
      flashMessage('Nenhum áudio detectado. Verifique o microfone')
      return
    }

    const heard = await transcribeDictation(apiKey, payload.audio, payload.mimeType, payload.durationMs)
    const { text: raw, enter } = store.settings.pressEnterCommand ? takeEnterCommand(heard) : { text: heard, enter: false }
    if (enter && !raw.trim()) {
      while (dictation.current) await new Promise((r) => setTimeout(r, 50))
      pressEnter(() => hotkeys.suppress(200))
      return
    }
    if (isLikelyHallucination(raw, payload.peak)) {
      flashMessage('Não entendi nada. Tente de novo', 'info')
      return
    }

    const focused = await foreground.query()
    const category = focused ? appCategory(focused.process, focused.title) : 'other'
    const s = store.settings
    const ide = focused && (s.variableRecognition || s.fileTagging) ? await ideContext(focused.process, focused.title) : null
    let text = await polishDictation(apiKey, raw, category, ide && s.variableRecognition ? spokenIdentifiers(raw, ide.source) : [])
    if (!text) return
    if (ide && s.fileTagging) text = tagFiles(text, ide.files)

    // colar agora soltaria as teclas de quem já está ditando de novo
    while (dictation.current) await new Promise((r) => setTimeout(r, 50))

    const target = await foreground.className()
    const toNote = target !== null && isNoTextWindow(target)
    if (toNote) {
      saveDictationToNote(text)
    } else {
      const signature = category === 'email' && s.emailSignature.trim()
      await pasteText(signature ? `${text}\n\n${signature}` : enter ? text : text + ' ', () => hotkeys.suppress(200))
      if (enter) pressEnter(() => hotkeys.suppress(200))
      if (store.settings.autoLearn) watcher.start(text)
    }
    lastText = text
    const before = progress()
    const item = store.addHistory({
      timestamp: Date.now(),
      rawText: raw,
      finalText: text,
      durationMs: payload.durationMs,
      latencyMs: Date.now() - t0,
      words: countWords(text),
      mode: session.mode,
      status: 'ok',
      app: focused?.process.toLowerCase() || undefined,
      category
    })
    broadcast('history:added', item)
    const mark = s.milestones && milestone(before, progress())
    if (mark) showNotice(milestoneNotice(mark))
    if (toNote) flashMessage('Ditado salvo em Notas', 'info')
  } catch (err) {
    const message =
      err instanceof GroqError ? err.message : err instanceof Error ? err.message : String(err)
    console.error('[dictation] erro', err)
    const item = store.addHistory({
      timestamp: Date.now(),
      rawText: '',
      finalText: '',
      durationMs: payload.durationMs,
      latencyMs: Date.now() - t0,
      words: 0,
      mode: session.mode,
      status: 'error',
      error: message
    })
    if (err instanceof GroqError && err.status === 429) {
      try {
        store.saveRetryAudio(item.id, payload.audio)
      } catch (saveErr) {
        console.error('[dictation] áudio não guardado', saveErr)
      }
    }
    broadcast('history:added', item)
    flashMessage(message)
  } finally {
    dictation.finish()
    if (barState.kind !== 'message') setBarState(dictation.barState())
  }
}

const retrying = new Set<string>()

/** Refaz um ditado que bateu no limite, sem colar: o foco já pode ser outro. Devolve o erro. */
async function retryHistory(id: string): Promise<string | null> {
  const original = store.history.find((h) => h.id === id)
  const path = original?.retryAudio
  const apiKey = store.getApiKey()
  if (!path || retrying.has(id)) return null
  if (!apiKey) return 'Configure sua chave da Groq'

  const t0 = Date.now()
  retrying.add(id)
  try {
    const file = readFileSync(path)
    const audio = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
    const raw = await transcribeDictation(apiKey, audio, 'audio/webm', original.durationMs)
    const text = await polishDictation(apiKey, raw, original.category)
    if (!text) return 'Não entendi nada. Tente de novo'

    const item = store.updateHistory(id, {
      rawText: raw,
      finalText: text,
      latencyMs: Date.now() - t0,
      words: countWords(text),
      status: 'ok',
      error: undefined,
      retryAudio: undefined
    })
    // mesmo canal do ditado novo: a Home troca o item pelo id
    if (item) broadcast('history:added', item)
    store.removeRetryAudio(path)
    return null
  } catch (err) {
    console.error('[dictation] erro ao tentar de novo', err)
    return err instanceof Error ? err.message : String(err)
  } finally {
    retrying.delete(id)
  }
}

async function pasteLast(): Promise<void> {
  if (!lastText) lastText = store.history.find((h) => h.status === 'ok')?.finalText ?? ''
  if (lastText) await pasteText(lastText + ' ', () => hotkeys.suppress(200))
}

// ---------------------------------------------------------------- transformações

let transforming = false

/** Troca o texto selecionado no app em foco pelo resultado da transformação. */
async function transformSelection(id: string): Promise<void> {
  const transform = store.transforms.find((t) => t.id === id)
  if (!transform || transforming || dictation.current) return
  const apiKey = store.getApiKey()
  if (!apiKey) {
    flashMessage('Configure sua chave da Groq')
    return
  }
  transforming = true
  try {
    await hotkeys.released()
    const origin = await foreground.query()
    const text = await copySelection(() => hotkeys.suppress(200))
    if (!text.trim()) {
      flashMessage('Selecione um texto primeiro', 'info')
      return
    }
    setBarState({ kind: 'processing' })
    const result = await transformText({ apiKey, model: store.settings.formattingModel, text, instruction: transform.prompt })
    const target = await foreground.query()
    while (dictation.current) await new Promise((r) => setTimeout(r, 50))
    setBarState(dictation.barState())
    // trocou de janela no meio: colar ali apagaria outra coisa
    if (origin?.process !== target?.process || origin?.title !== target?.title) {
      clipboard.writeText(result)
      flashMessage('Pronto. Cole com Ctrl+V', 'info')
      return
    }
    await pasteText(result, () => hotkeys.suppress(200))
  } catch (err) {
    console.error('[transform]', err)
    setBarState(dictation.barState())
    flashMessage(err instanceof GroqError ? err.message : 'Não consegui transformar o texto')
  } finally {
    transforming = false
  }
}

// ---------------------------------------------------------------- reuniões

// falhar aqui não pode derrubar um ditado já transcrito; a conta em memória segue valendo
function saveQuota(entries: QuotaEntry[]): void {
  try {
    writeFileSync(quotaFile, JSON.stringify(entries))
  } catch (err) {
    console.warn('[quota] não salvou', err)
  }
}

function readQuota(): QuotaEntry[] {
  try {
    return JSON.parse(readFileSync(quotaFile, 'utf8')) as QuotaEntry[]
  } catch {
    return []
  }
}

function syncMeetingBar(): void {
  bar?.webContents.send('bar:meeting', {
    active: meetingPhase === 'recording',
    startedAt: activeMeeting?.startedAt ?? 0,
    alert: activeMeeting?.alert ?? null
  })
  setBarState(barState)
  broadcast('meetings:changed')
}

function setMeetingAlert(alert: string): void {
  if (!activeMeeting) return
  activeMeeting.alert = alert
  syncMeetingBar()
}

function toggleMeeting(): void {
  if (meetingPhase === 'idle') startMeeting()
  else if (meetingPhase === 'recording') stopMeeting()
}

function startMeeting(): void {
  if (!store.getApiKey()) {
    flashMessage('Configure sua chave da Groq')
    openHub('settings')
    return
  }
  let id: string
  try {
    id = meetings.create(Date.now()).id
    const now = Date.now()
    const event = calendarEvents.find((e) => now >= e.start - 10 * 60_000 && now < e.end)
    if (event) meetings.update(id, (m) => { m.title = event.title })
  } catch (err) {
    console.error('[meeting] não criou a reunião', err)
    showNotice(failedNotice('Não consegui salvar a reunião no disco'))
    return
  }
  // sem resposta da barra, o atalho não pode ficar preso em "starting"
  const timers = [setTimeout(() => onMeetingFailed('A gravação não respondeu'), MEETING_TRANSITION_MS)]
  activeMeeting = { id, startedAt: 0, alert: null, saveFailed: false, timers }
  meetingPhase = 'starting'
  broadcast('meetings:changed')
  bar?.webContents.send('meeting:start', { id, micDeviceId: store.settings.micDeviceId })
}

function onMeetingFailed(message: string): void {
  if (!activeMeeting) return
  activeMeeting.timers.forEach(clearTimeout)
  try {
    meetings.delete(activeMeeting.id)
  } catch (err) {
    console.error('[meeting] não apagou a reunião vazia', err)
  }
  activeMeeting = null
  meetingPhase = 'idle'
  syncMeetingBar()
  showNotice(failedNotice(message))
}

function stopMeeting(): void {
  if (!activeMeeting || meetingPhase !== 'recording') return
  activeMeeting.timers.forEach(clearTimeout)
  activeMeeting.timers = [setTimeout(onMeetingStopped, MEETING_TRANSITION_MS)]
  meetingPhase = 'stopping'
  broadcast('meetings:changed')
  bar?.webContents.send('meeting:stop')
}

function onMeetingStopped(): void {
  if (!activeMeeting) return
  const { id, startedAt, saveFailed, timers } = activeMeeting
  timers.forEach(clearTimeout)
  let meeting: Meeting | null = null
  try {
    meeting = meetings.update(id, (m) => {
      m.stopped = true
      m.durationMs = Date.now() - startedAt
    })
  } catch (err) {
    console.error('[meeting] não finalizou a reunião', err) // volta pela recuperação ao abrir
  }
  activeMeeting = null
  meetingPhase = 'idle'
  syncMeetingBar()
  const accidental = meeting !== null && !saveFailed && recordingNotice(meeting) === 'accidental'
  if (accidental) queue.hold(id) // não gasta limite até a escolha
  queue.kick()
  if (saveFailed) showNotice(saveFailedNotice())
  else if (meeting) showNotice(stoppedNotice(meeting))
  if (!accidental) watchTranscription(id)
}

/** A barra caiu: fecha a reunião com o que já está em disco e sobe a barra de novo. */
function onBarCrashed(): void {
  if (activeMeeting) {
    activeMeeting.saveFailed = true
    onMeetingStopped()
    try {
      meetings.recoverInterrupted()
      queue.kick()
    } catch (err) {
      console.error('[meeting] recuperação falhou', err)
    }
  }
  bar?.webContents.reload()
}

// ---------------------------------------------------------------- avisos

function positionNotice(): void {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const { x, y, width, height } = display.workArea
  noticeWin?.setBounds({
    x: Math.round(x + (width - NOTICE_WIDTH) / 2),
    y: Math.round(y + height - BAR_HEIGHT - NOTICE_HEIGHT - 8),
    width: NOTICE_WIDTH,
    height: NOTICE_HEIGHT
  })
}

function createNotice(): void {
  noticeWin = new BrowserWindow({
    width: NOTICE_WIDTH,
    height: NOTICE_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false, // recebe cliques sem tirar o foco da reunião
    alwaysOnTop: true,
    type: 'toolbar',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true
    }
  })
  noticeWin.setAlwaysOnTop(true, 'screen-saver')
  noticeWin.on('closed', () => {
    noticeWin = null
  })
  noticeWin.setContentProtection(store.settings.hideFromCapture)
  load(noticeWin, 'notice') // ao carregar, 'notice:ready' chama presentNotice
}

function presentNotice(): void {
  clearTimeout(noticeTimer)
  const notice = notices[0]
  if (notice && !noticeWin) {
    createNotice()
    return
  }
  noticeWin?.webContents.send('notice:show', notice ?? null)
  if (!notice) {
    noticeWin?.hide()
    return
  }
  positionNotice()
  noticeWin?.showInactive()
  if (notice.autoCloseMs) noticeTimer = setTimeout(() => finishNotice('dismiss'), notice.autoCloseMs)
}

function showNotice(notice: Notice): void {
  notices.push(notice)
  if (notices.length === 1) presentNotice()
}

function finishNotice(action: NoticeAction['action']): void {
  const id = notices.shift()?.meetingId
  if (action === 'open') openHub('meetings')
  if (action === 'settings') openHub('settings')
  if (action === 'insights') openHub('insights')
  if (action === 'record' && meetingPhase === 'idle') startMeeting()
  if (id && action === 'keep') {
    queue.release(id)
    watchTranscription(id)
  }
  if (id && action === 'discard') {
    meetings.delete(id)
    scheduledAnalyses.get(id)?.abort()
    queue.release(id)
    broadcast('meetings:changed')
  }
  presentNotice()
}

function noticeTranscription(id: string): void {
  if (!awaitingTranscription.has(id)) return
  const meeting = meetings.get(id)
  const notice = meeting && transcriptionNotice(meeting)
  if (meeting && !notice) return
  awaitingTranscription.delete(id)
  if (notice) showNotice(notice)
}

/** Reunião sem nada a enviar não passa pela fila: já termina aqui. */
function watchTranscription(id: string): void {
  awaitingTranscription.add(id)
  noticeTranscription(id)
  scheduleMeetingAnalysis(id)
}

function meetingDetail(id: string): MeetingDetail | null {
  const meeting = meetings.get(id)
  return meeting && { meeting, status: meetingStatus(meeting), transcript: buildTranscript(meeting) }
}

function finishedMeeting(id: string): MeetingDetail | null {
  const detail = meetingDetail(id)
  return detail?.status === 'done' || detail?.status === 'done_with_gaps' ? detail : null
}

function scheduleMeetingAnalysis(id: string): void {
  if (scheduledAnalyses.has(id)) return
  const meeting = meetings.get(id)
  if (!meeting || meeting.analysis?.status !== 'pending') return
  const status = meetingStatus(meeting)
  if (status !== 'done' && status !== 'done_with_gaps') return

  const controller = new AbortController()
  scheduledAnalyses.set(id, controller)
  analysisQueue = analysisQueue.then(async () => {
    const detail = finishedMeeting(id)
    if (!detail || controller.signal.aborted) return
    try {
      const apiKey = store.getApiKey()
      const model = store.settings.formattingModel
      const result = await analyzeTranscript(detail.transcript, (text) => {
        if (!apiKey) throw new GroqError('Configure sua chave da Groq para gerar a análise.')
        return analyzeMeetingText({ apiKey, model, text, signal: controller.signal })
      })
      meetings.update(id, (m) => { m.analysis = { status: 'ready', ...result } })
      if (store.settings.openSummary && !dictation.current) openHub(`meeting/${id}`)
    } catch (err) {
      if (controller.signal.aborted) return
      console.error('[meetings] falha na análise', err)
      let message = 'Não foi possível gerar a análise. Tente novamente.'
      if (err instanceof GroqError) {
        if (!err.status || err.status === 401 || err.status === 429) message = err.message
        if (err.status === 413) message = 'O trecho excedeu o limite do modelo da Groq. Tente outro modelo nas configurações.'
      }
      meetings.update(id, (m) => { m.analysis = { status: 'error', message } })
    }
  }).catch((err: unknown) => {
    console.error('[meetings] falha ao salvar a análise', err)
  }).finally(() => {
    scheduledAnalyses.delete(id)
    broadcast('meetings:changed')
  })
}

async function saveMeetingPdf(detail: MeetingDetail, parent: BrowserWindow | null): Promise<boolean> {
  const date = new Date(detail.meeting.startedAt)
  const day = new Intl.DateTimeFormat('pt-BR').format(date).replace(/\//g, '-')
  const options = {
    title: 'Exportar reunião como PDF',
    defaultPath: join(app.getPath('documents'), 'Reunião ' + day + '.pdf'),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  }
  const { canceled, filePath } = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (canceled || !filePath) return false

  const directory = await mkdtemp(join(app.getPath('temp'), 'to-voice-report-'))
  let printWindow: BrowserWindow | undefined
  try {
    const htmlPath = join(directory, 'report.html')
    const logo = readFileSync(iconPath('icon.png')).toString('base64')
    await writeFile(htmlPath, meetingReportHtml(detail, logo))
    printWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
    await printWindow.loadFile(htmlPath)
    const pdf = await printWindow.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true })
    await writeFile(filePath, pdf)
    return true
  } finally {
    printWindow?.destroy()
    await rm(directory, { recursive: true }).catch((err: unknown) => {
      console.error('[meetings] falha ao remover relatório temporário', err)
    })
  }
}

// ---------------------------------------------------------------- chamadas e agenda

async function pollCalls(): Promise<void> {
  if (store.settings.detectMeetings === 'off') return
  const apps = await audioHelper.micApps()
  if (!apps) return
  const change = callDetector.step(callApp(apps))
  if (change?.kind === 'started' && meetingPhase === 'idle') {
    if (store.settings.detectMeetings === 'start') startMeeting()
    else showNotice(callNotice(change.app))
  }
  if (change?.kind === 'ended' && store.settings.autoEndMeeting) stopMeeting()
}

let calendarEvents: CalendarEvent[] = []
let calendarError: string | null = null
const notifiedEvents = new Set<string>()

/** O endereço é secreto: nunca entra em mensagem nem em log. */
async function fetchCalendar(url: string): Promise<CalendarEvent[]> {
  const res = await net.fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!res) throw new Error('Sem conexão com a agenda')
  if (!res.ok) throw new Error(`A agenda recusou o endereço (${res.status})`)
  const ics = await res.text()
  if (ics.length > CALENDAR_MAX_CHARS || !ics.trimStart().startsWith('BEGIN:VCALENDAR')) throw new Error('Esse endereço não é de uma agenda (.ics)')
  const now = Date.now()
  return parseCalendar(ics, now - 3_600_000, now + 7 * 86_400_000)
}

async function refreshCalendar(): Promise<void> {
  const url = store.getCalendarUrl()
  if (!url) return
  try {
    const events = await fetchCalendar(url)
    if (store.getCalendarUrl() !== url) return // trocada ou desconectada no meio
    calendarEvents = events
    calendarError = null
  } catch (err) {
    calendarError = err instanceof Error ? err.message : 'Não consegui ler a agenda'
  }
  broadcast('calendar:changed')
}

function calendarState(): CalendarState {
  const now = Date.now()
  return { connected: store.getCalendarUrl() !== null, error: calendarError, events: calendarEvents.filter((e) => e.end > now).slice(0, 4) }
}

function notifyCalendar(): void {
  const { calendarNotice: minutes } = store.settings
  if (minutes < 0 || meetingPhase !== 'idle') return
  const event = dueEvent(calendarEvents, Date.now(), minutes, notifiedEvents)
  if (!event) return
  notifiedEvents.add(event.id)
  showNotice(calendarNotice(event.title, event.start))
}

// ---------------------------------------------------------------- MCP, links e lembrete

function mcpServer(): McpServer {
  return {
    command: process.execPath,
    args: [join(app.getAppPath(), 'out', 'main', 'mcp.js'), app.getPath('userData')],
    env: { ELECTRON_RUN_AS_NODE: '1' }
  }
}

function mcpInfo(): McpInfo {
  return { clients: { claude: clientStatus('claude'), cursor: clientStatus('cursor') }, ...manualSetup(mcpServer()) }
}

/** tovoice://ditar, tovoice://reuniao, tovoice://notas. Um site também consegue abrir: só com o ajuste ligado. */
function openLink(argv: string[]): boolean {
  const link = argv.find((a) => a.toLowerCase().startsWith(`${LINK_SCHEME}:`))
  if (!link) return false
  if (!store.settings.externalLinks) return true
  const action = link.slice(LINK_SCHEME.length + 1).replace(/\//g, '').toLowerCase()
  if (action === 'ditar') {
    if (dictation.current) stopDictation()
    else hotkeys.startHandsFree()
  } else if (action === 'reuniao') toggleMeeting()
  else if (action === 'notas') openNotesWindow()
  return true
}

const typing = { since: 0, keys: 0, remindedAt: 0 }

/** Digitou muito em pouco tempo: lembra do ditado, no máximo uma vez a cada 4 horas. */
function remindTyping(): void {
  const now = Date.now()
  if (!store.settings.typingReminder || dictation.busy || now - typing.remindedAt < 4 * 3_600_000) return
  if (now - typing.since > 30_000) Object.assign(typing, { since: now, keys: 0 })
  if (++typing.keys < 100) return
  typing.remindedAt = now
  flashMessage(`Segure ${comboLabel(store.settings.hotkey)} para ditar`, 'info')
}

// ---------------------------------------------------------------- tray

function buildTrayMenu(): Menu {
  const s = store.settings
  return Menu.buildFromTemplate([
    { label: 'Abrir To Voice', click: () => openHub() },
    { label: `Atalho: ${comboLabel(s.hotkey)}`, enabled: false },
    { type: 'separator' },
    {
      label: 'Mostrar barra flutuante',
      type: 'checkbox',
      checked: s.showBar,
      click: (item) => applySettings({ showBar: item.checked })
    },
    { label: 'Colar última transcrição (Alt+Shift+Z)', click: () => void pasteLast() },
    { label: 'Notas', click: () => openNotesWindow() },
    { label: 'Configurações', click: () => openHub('settings') },
    { type: 'separator' },
    { label: 'Sair', click: () => app.quit() }
  ])
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(iconPath('tray.png')))
  tray.setToolTip('To Voice')
  tray.setContextMenu(buildTrayMenu())
  tray.on('click', () => openHub())
}

// ---------------------------------------------------------------- settings

/** Faz o Windows consumir a tecla do atalho; o hook de baixo nível continua vendo keydown/keyup. */
function claimHotkey(): void {
  const s = store.settings
  for (const a of [claimedHotkey, ...claimedExtras]) if (a) globalShortcut.unregister(a)
  claimedHotkey = claim(comboAccelerator(s.hotkey))
  const handsFree = sameCombo(s.handsFreeHotkey, s.hotkey) ? [] : s.handsFreeHotkey
  const transforms = s.transformsEnabled ? store.transforms.map((t) => t.hotkey) : []
  claimedExtras = [handsFree, s.meetingHotkey, s.notesHotkey, ...transforms].map((combo) => claim(comboAccelerator(combo)))
  // só tecla que digita precisa esperar para distinguir toque de "segurar"
  hotkeys.deferStart = claimedHotkey !== null && typesCharacter(s.hotkey)
}

function claim(accelerator: string | null): string | null {
  if (!accelerator) return null
  try {
    return globalShortcut.register(accelerator, () => {}) ? accelerator : null
  } catch (err) {
    console.warn('[hotkeys] tecla sem accelerator, ela continuará digitando', accelerator, err)
    return null
  }
}

function syncHotkeys(): void {
  const s = store.settings
  hotkeys.setCombo(s.hotkey)
  hotkeys.setExtraCombos(s.handsFreeHotkey, s.meetingHotkey, s.notesHotkey)
  hotkeys.setTransforms(s.transformsEnabled ? store.transforms : [])
  claimHotkey()
}

function replayHotkeyTap(): void {
  // com o atalho registrado, o Windows consumiria também a tecla redigitada
  if (claimedHotkey) globalShortcut.unregister(claimedHotkey)
  hotkeys.replayTap()
  setTimeout(claimHotkey, REPLAY_MS)
}

function syncAudioHelper(): void {
  if (store.settings.muteWhileDictating || store.settings.detectMeetings !== 'off') audioHelper.start()
  else audioHelper.stop()
}

function applySettings(patch: Partial<Settings>): Settings {
  const next = store.updateSettings(patch)
  if (patch.hotkey || patch.handsFreeHotkey || patch.meetingHotkey || patch.notesHotkey || patch.transformsEnabled !== undefined) syncHotkeys()
  if (patch.theme) nativeTheme.themeSource = patch.theme
  if (patch.openAtLogin !== undefined && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: next.openAtLogin })
  }
  if (patch.showBar !== undefined) setBarState({ kind: 'idle' })
  if (patch.autoLearn !== undefined) {
    if (next.autoLearn) fieldReader.warm()
    else {
      watcher.finish()
      fieldReader.stop()
    }
  }
  if (patch.hideFromCapture !== undefined) for (const w of [bar, notesWin, noticeWin]) w?.setContentProtection(next.hideFromCapture)
  if (patch.externalLinks !== undefined && app.isPackaged) {
    if (next.externalLinks) app.setAsDefaultProtocolClient(LINK_SCHEME)
    else app.removeAsDefaultProtocolClient(LINK_SCHEME)
  }
  if (patch.muteWhileDictating !== undefined || patch.detectMeetings !== undefined) syncAudioHelper()
  tray?.setContextMenu(buildTrayMenu())
  broadcast('settings:changed', next)
  return next
}

// ---------------------------------------------------------------- IPC

function registerIpc(): void {
  ipcMain.handle('settings:get', () => store.settings)
  ipcMain.handle('settings:set', (_e, patch: Partial<Settings>) => applySettings(patch))
  // volta tudo ao padrão, menos quem é a pessoa
  ipcMain.handle('settings:reset', () => {
    const { userName, onboardingDone } = store.settings
    return applySettings({ ...DEFAULT_SETTINGS, userName, onboardingDone })
  })

  ipcMain.handle('calendar:get', calendarState)
  ipcMain.handle('calendar:set', async (_e, value: string) => {
    const url = value.trim() ? calendarUrl(value) : ''
    calendarEvents = url ? await fetchCalendar(url) : [] // endereço errado não substitui o que funciona
    calendarError = null
    store.setCalendarUrl(url)
    broadcast('calendar:changed')
  })

  ipcMain.handle('mcp:get', mcpInfo)
  ipcMain.handle('mcp:set', (_e, client: McpClient, on: boolean) => {
    const file = configFile(client)
    if (!file) throw new Error('Esse app não está instalado')
    updateConfig(file, on ? mcpServer() : null)
    return mcpInfo()
  })

  ipcMain.handle('data:export', async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender)!
    const { canceled, filePath } = await dialog.showSaveDialog(parent, {
      defaultPath: join(app.getPath('documents'), 'to-voice-dicionario-e-snippets.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (canceled || !filePath) return false
    await writeFile(filePath, exportData(store.dictionary, store.snippets))
    return true
  })
  ipcMain.handle('data:import', async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender)!
    const { filePaths } = await dialog.showOpenDialog(parent, { filters: [{ name: 'Listas', extensions: ['json', 'csv', 'txt'] }] })
    if (!filePaths[0]) return null
    let data: ReturnType<typeof parseImport>
    try {
      data = parseImport(readFileSync(filePaths[0], 'utf8'))
    } catch {
      throw new Error('Não consegui ler esse arquivo')
    }
    for (const entry of data.dictionary) store.addDictionary(entry)
    for (const snippet of data.snippets) {
      const same = store.snippets.find((s) => s.trigger.trim().toLowerCase() === snippet.trigger.toLowerCase())
      store.saveSnippet({ ...snippet, id: same?.id })
    }
    broadcast('dictionary:changed')
    return { dictionary: data.dictionary.length, snippets: data.snippets.length }
  })
  ipcMain.handle('apiKey:has', () => Boolean(store.getApiKey()))
  ipcMain.handle('apiKey:set', async (_e, key: string) => {
    if (key.trim()) await testApiKey(key.trim())
    store.setApiKey(key)
    return true
  })
  ipcMain.handle('hotkey:record', async () => {
    const combo = await hotkeys.recordCombo()
    return { combo, label: comboLabel(combo) }
  })
  ipcMain.handle('hotkey:cancelRecord', () => hotkeys.cancelRecording())
  ipcMain.handle('hotkey:label', (_e, combo: number[]) => comboLabel(combo))

  ipcMain.handle('history:list', () => store.history)
  ipcMain.handle('history:delete', (_e, id: string) => store.deleteHistory(id))
  ipcMain.handle('history:clear', () => store.clearHistory())

  ipcMain.handle('notes:list', () => store.notes)
  ipcMain.handle('notes:create', () => {
    const note = store.createNote()
    broadcast('notes:changed')
    return note
  })
  ipcMain.handle('notes:save', (_e, id: string, patch: { title?: unknown; content?: unknown; pinned?: unknown }) => {
    const clean = {
      ...(typeof patch.title === 'string' && { title: patch.title }),
      ...(typeof patch.content === 'string' && { content: patch.content }),
      ...(typeof patch.pinned === 'boolean' && { pinned: patch.pinned })
    }
    store.updateNote(id, clean)
    broadcast('notes:changed')
  })
  ipcMain.handle('notes:delete', (_e, id: string) => {
    store.deleteNote(id)
    broadcast('notes:changed')
  })
  ipcMain.handle('notes:transform', async (_e, text: string, instruction: string) => {
    const apiKey = store.getApiKey()
    if (!apiKey) throw new Error('Configure sua chave da Groq')
    return transformText({ apiKey, model: store.settings.formattingModel, text, instruction })
  })
  ipcMain.handle('history:retry', (_e, id: string) => retryHistory(id))

  ipcMain.handle('dictionary:list', () => store.dictionary)
  ipcMain.handle('dictionary:add', (_e, entry: Omit<DictionaryEntry, 'id'>) => {
    const added = store.addDictionary(entry)
    broadcast('dictionary:changed')
    return added
  })
  ipcMain.handle(
    'dictionary:update',
    (_e, id: string, patch: Partial<Pick<DictionaryEntry, 'phrase' | 'variants'>>) => {
      const updated = store.updateDictionary(id, patch)
      broadcast('dictionary:changed')
      return updated
    }
  )
  ipcMain.handle('dictionary:delete', (_e, id: string) => {
    store.deleteDictionary(id)
    broadcast('dictionary:changed')
  })

  ipcMain.handle('transforms:list', () => store.transforms)
  ipcMain.handle('transforms:save', (_e, transform: Omit<Transform, 'id'> & { id?: string }) => {
    const saved = store.saveTransform(transform)
    syncHotkeys()
    return saved
  })
  ipcMain.handle('transforms:delete', (_e, id: string) => {
    store.deleteTransform(id)
    if (store.settings.autoTransformId === id) applySettings({ autoTransformId: '' })
    syncHotkeys()
  })
  ipcMain.handle('transforms:reset', () => {
    store.resetTransforms()
    if (!store.transforms.some((t) => t.id === store.settings.autoTransformId)) applySettings({ autoTransformId: '' })
    syncHotkeys()
    return store.transforms
  })

  ipcMain.handle('insights:get', () => store.insights)
  ipcMain.handle('insights:voiceProfile', async () => {
    const apiKey = store.getApiKey()
    if (!apiKey) throw new Error('Configure sua chave da Groq')
    const samples = store.history
      .filter((h) => h.status === 'ok' && h.words > 5)
      .slice(0, 80)
      .map((h) => h.finalText)
      .join('\n---\n')
      .slice(0, 9_000)
    const profile = { ...(await describeVoice({ apiKey, model: store.settings.formattingModel, samples })), createdAt: Date.now() }
    store.setVoiceProfile(profile)
    return profile
  })
  ipcMain.handle('insights:copyImage', async (event, area: Electron.Rectangle) => {
    clipboard.writeImage(await event.sender.capturePage(area))
  })
  ipcMain.handle('notes:openWindow', (_e, id: string) => openNotesWindow(id))

  // a barra só deixa de ser atravessada pelo clique quando o cursor está sobre a pílula
  ipcMain.on('bar:hover', (_e, over: boolean) => bar?.setIgnoreMouseEvents(!over, { forward: true }))
  ipcMain.on('bar:action', (_e, action: 'start' | 'stop' | 'cancel' | 'startMeeting' | 'stopMeeting') => {
    if (action === 'start') hotkeys.startHandsFree()
    else if (action === 'stop') stopDictation()
    else if (action === 'cancel') cancelDictation()
    else if (action === 'stopMeeting') stopMeeting()
    else if (meetingPhase === 'idle') startMeeting()
  })

  ipcMain.handle('snippets:list', () => store.snippets)
  ipcMain.handle('snippets:save', (_e, snippet: Snippet) => store.saveSnippet(snippet))
  ipcMain.handle('snippets:delete', (_e, id: string) => store.deleteSnippet(id))

  // em fila, para os textos entrarem na ordem em que foram falados
  ipcMain.handle('dictation:audio', (_e, payload: AudioPayload) => {
    const receivedAt = Date.now()
    audioQueue = audioQueue.then(() => handleAudio(payload, receivedAt)).catch((err) => console.error('[dictation] fila', err))
    return audioQueue
  })
  ipcMain.on('dictation:micError', (_e, message: string) => {
    if (dictation.current) clearTimeout(dictation.current.maxTimer)
    dictation.cancel()
    audioHelper.restore()
    hotkeys.reset()
    flashMessage(message)
  })
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.on('meeting:started', () => {
    if (!activeMeeting) return
    activeMeeting.timers.forEach(clearTimeout)
    activeMeeting.startedAt = Date.now()
    const maxMs = store.settings.meetingMaxMinutes * 60_000
    activeMeeting.timers = [
      ...(maxMs > MEETING_ALERT_MS ? [setTimeout(() => setMeetingAlert('Gravando há 2 horas'), MEETING_ALERT_MS)] : []),
      setTimeout(() => setMeetingAlert('Termina em 5 minutos'), maxMs - MEETING_WARN_MS),
      setTimeout(stopMeeting, maxMs)
    ]
    meetingPhase = 'recording'
    syncMeetingBar()
  })
  ipcMain.on('meeting:failed', (_e, message: string) => onMeetingFailed(message))
  ipcMain.on('meeting:stopped', onMeetingStopped)
  ipcMain.on('meeting:channelLost', (_e, lost: { id: string; channel: MeetingChannel; atMs: number }) => {
    setMeetingAlert(lost.channel === 'mic' ? 'Microfone desconectado' : 'Som do computador desconectado')
    try {
      meetings.update(lost.id, (m) => m.lostChannels.push({ channel: lost.channel, atMs: lost.atMs }))
    } catch (err) {
      console.error('[meeting] não registrou o canal perdido', err)
    }
  })
  ipcMain.handle('meeting:chunk', (_e, c: MeetingChunk) => {
    try {
      meetings.appendChunk(c.id, c.channel, c.index, c.startMs, c.data)
    } catch (err) {
      console.error('[meeting] erro ao salvar', err)
      if (activeMeeting) activeMeeting.saveFailed = true
      setMeetingAlert('Erro ao salvar a gravação')
      stopMeeting() // disco cheio: para e mantém o que já foi salvo
    }
  })
  ipcMain.handle('meeting:partEnd', (_e, p: { id: string; channel: MeetingChannel; index: number; durationMs: number; peak: number }) => {
    try {
      meetings.finishPart(p.id, p.channel, p.index, p.durationMs, p.peak)
      if (p.id !== activeMeeting?.id) queue.kick() // parte que fechou depois de a reunião parar
    } catch (err) {
      console.error('[meeting] não fechou a parte', err) // volta pela recuperação ao abrir
    }
  })

  ipcMain.handle('meetings:list', (): MeetingSummary[] =>
    meetings.list().map(({ id, title, startedAt, durationMs, ...rest }) => ({
      folder: rest.folder,
      summary: rest.analysis?.status === 'ready' ? rest.analysis.summary : [],
      openTasks: rest.analysis?.status === 'ready' ? rest.analysis.tasks.filter((t) => !t.done).length : 0,
      id,
      title,
      startedAt,
      durationMs,
      analysisStatus: rest.analysis?.status,
      status: meetingStatus({ id, title, startedAt, durationMs, ...rest })
    }))
  )
  ipcMain.handle('meetings:get', (_e, id: string) => meetingDetail(id))
  ipcMain.handle('meetings:analyze', (_e, id: string) => {
    const detail = finishedMeeting(id)
    if (!detail || scheduledAnalyses.has(id) || detail.meeting.analysis?.status === 'ready') return
    meetings.update(id, (m) => { m.analysis = { status: 'pending' } })
    scheduleMeetingAnalysis(id)
    broadcast('meetings:changed')
  })
  ipcMain.handle('meetings:copyReport', (_e, id: string) => {
    const detail = finishedMeeting(id)
    if (!detail) throw new Error('Relatório indisponível')
    clipboard.writeText(meetingReportText(detail))
  })
  ipcMain.handle('meetings:exportPdf', (event, id: string) => {
    const detail = finishedMeeting(id)
    if (!detail) throw new Error('Relatório indisponível')
    return saveMeetingPdf(detail, BrowserWindow.fromWebContents(event.sender))
  })
  ipcMain.handle('meetings:rename', (_e, id: string, title: string) => {
    meetings.update(id, (m) => {
      m.title = title.trim() || m.title
    })
    broadcast('meetings:changed')
  })
  ipcMain.handle('meetings:setFolder', (_e, id: string, folder: string) => {
    meetings.update(id, (m) => {
      m.folder = folder.trim() || undefined
    })
    broadcast('meetings:changed')
  })
  // sem aviso às telas: quem digita é a única que mostra as anotações
  ipcMain.handle('meetings:setNotes', (_e, id: string, notes: string) => {
    meetings.update(id, (m) => {
      m.notes = notes
    })
  })
  ipcMain.handle('meetings:setTaskDone', (_e, id: string, index: number, done: boolean) => {
    meetings.update(id, (m) => {
      if (m.analysis?.status === 'ready' && m.analysis.tasks[index]) m.analysis.tasks[index].done = done
    })
    broadcast('meetings:changed')
  })
  ipcMain.handle('meetings:ask', (_e, question: string, id: string | null, history: { question: string; answer: string }[]) => {
    const apiKey = store.getApiKey()
    if (!apiKey) throw new Error('Configure sua chave da Groq')
    const ids = id ? [id] : meetings.list().map((m) => m.id)
    const details = ids.flatMap((i) => meetingDetail(i) ?? [])
    if (details.length === 0) throw new Error('Nenhuma reunião gravada ainda')
    return askMeetings({
      apiKey,
      model: store.settings.formattingModel,
      question,
      context: meetingContext(details, question),
      history: history.slice(-3).map((h) => ({ question: h.question, answer: h.answer.slice(0, 800) }))
    })
  })
  ipcMain.handle('meetings:delete', (_e, id: string) => {
    if (id === activeMeeting?.id) return
    meetings.delete(id)
    scheduledAnalyses.get(id)?.abort()
    broadcast('meetings:changed')
  })
  ipcMain.handle('meetings:retry', () => queue.kick())
  ipcMain.handle('meetings:toggle', () => toggleMeeting())
  ipcMain.handle('meetings:phase', () => meetingPhase)

  ipcMain.on('notice:ready', presentNotice)
  ipcMain.on('notice:action', (_e, action: NoticeAction['action'] | 'close') => {
    const notice = notices[0]
    if (!notice) return
    // ✕ nunca apaga nada; só vale uma ação do aviso que está na tela
    if (action === 'close') finishNotice(notice.primary.action === 'keep' ? 'keep' : 'dismiss')
    else if (action === notice.primary.action || action === notice.secondary.action) finishNotice(action)
  })
}

// ---------------------------------------------------------------- boot

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    if (!openLink(argv)) openHub()
  })

  app.whenReady().then(() => {
    app.setAppUserModelId('com.tovoice.app')
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) =>
      cb(permission === 'media' || permission === 'clipboard-sanitized-write')
    )
    session.defaultSession.setPermissionCheckHandler(
      (_wc, permission) => permission === 'media' || permission === 'clipboard-sanitized-write'
    )
    // loopback do Windows: o som do computador, sem seletor de tela
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
      void desktopCapturer
        .getSources({ types: ['screen'] })
        .then(([source]) => callback(source ? { video: source, audio: 'loopback' } : {}))
        .catch(() => callback({}))
    })

    nativeTheme.themeSource = store.settings.theme
    registerIpc()
    createBar()
    createTray()

    hotkeys = new HotkeyManager(store.settings.hotkey)
    hotkeys.on('start', () => startDictation('ptt'))
    hotkeys.on('lock', () => lockHandsFree())
    hotkeys.on('stop', () => stopDictation())
    hotkeys.on('cancel', () => cancelDictation())
    hotkeys.on('tap', replayHotkeyTap)
    hotkeys.on('startHandsFree', () => startDictation('handsfree'))
    hotkeys.on('meeting', toggleMeeting)
    hotkeys.on('notes', toggleNotesWindow)
    hotkeys.on('transform', (id: string) => void transformSelection(id))
    hotkeys.on('activity', () => {
      watcher.keyActivity()
      remindTyping()
    })
    foreground.start()
    if (store.settings.autoLearn) fieldReader.warm()
    hotkeys.startHook()

    globalShortcut.register('Alt+Shift+Z', () => void pasteLast())
    syncHotkeys()
    try {
      const interrupted = meetings.recoverInterrupted()
      for (const m of meetings.list()) {
        const status = meetingStatus(m)
        if (status === 'transcribing' || status === 'waiting') awaitingTranscription.add(m.id)
        else if (m.analysis?.status === 'pending') scheduleMeetingAnalysis(m.id)
      }
      queue.kick()
      interrupted.forEach((m) => watchTranscription(m.id))
    } catch (err) {
      console.error('[meeting] recuperação falhou', err) // disco cheio não pode impedir o ditado
    }

    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: store.settings.openAtLogin })
    if (!store.settings.onboardingDone || !store.getApiKey()) openHub('welcome')

    screen.on('display-metrics-changed', () => positionBar())
    screen.on('display-removed', () => positionBar())
    setInterval(followCursor, FOLLOW_MS)
    app.on('child-process-gone', (_e, details) => {
      if (details.type === 'GPU') restoreTransparency([bar, noticeWin])
    })
    syncAudioHelper()
    setInterval(() => void pollCalls(), CALL_POLL_MS)
    void refreshCalendar()
    setInterval(() => void refreshCalendar(), CALENDAR_REFRESH_MS)
    setInterval(notifyCalendar, 10_000)
    powerMonitor.on('resume', () => bar?.webContents.send('audio:warm'))
    powerMonitor.on('unlock-screen', () => bar?.webContents.send('audio:warm'))
    nativeTheme.on('updated', () => {
      for (const w of [hub, notesWin]) if (w && !w.isDestroyed()) w.setTitleBarOverlay(titleBarOverlay())
    })
  })

  app.on('before-quit', () => {
    quitting = true
    watcher.finish()
    store.flush()
  })
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    stopRestoring()
    hotkeys?.stopHook()
    foreground.stop()
    audioHelper.stop()
    fieldReader.stop()
  })
  // app de tray: não sai quando as janelas fecham
  app.on('window-all-closed', () => {})
}
