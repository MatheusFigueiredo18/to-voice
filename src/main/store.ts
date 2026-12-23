import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import {
  DEFAULT_SETTINGS,
  type DictionaryEntry,
  type HistoryItem,
  type LearnedCorrection,
  type Insights,
  type Note,
  type Settings,
  type Snippet,
  type Stats,
  type Transform,
  type VoiceProfile
} from '../shared/types'
import { migrateSettings, type StoredSettings } from '../shared/migrate'
import { emptyStats, recordDictation, statsFromHistory } from '../shared/stats'
import { DEFAULT_TRANSFORMS } from '../shared/transforms'
import { entryVariants } from './textProcessing'
import { learnCorrection, type LearnOutcome } from './corrections'

interface Data {
  settings: Settings
  apiKeyEnc: string | null
  calendarEnc: string | null
  history: HistoryItem[]
  dictionary: DictionaryEntry[]
  snippets: Snippet[]
  notes: Note[]
  transforms: Transform[]
  stats: Stats
  voiceProfile: VoiceProfile | null
}

const MAX_HISTORY = 1000

class Store {
  private file = join(app.getPath('userData'), 'to-voice.json')
  private retryDir = join(app.getPath('userData'), 'dictation-retry')
  private data: Data
  private saveTimer: NodeJS.Timeout | null = null

  constructor() {
    this.data = this.load()
  }

  private load(): Data {
    const empty: Data = {
      settings: { ...DEFAULT_SETTINGS },
      apiKeyEnc: null,
      calendarEnc: null,
      history: [],
      dictionary: [],
      snippets: [],
      notes: [],
      transforms: structuredClone(DEFAULT_TRANSFORMS),
      stats: emptyStats(),
      voiceProfile: null
    }
    if (!existsSync(this.file)) return empty
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Data>
      const settings = migrateSettings(parsed.settings as StoredSettings)
      // até a 0.3.1 cada termo tinha uma só substituição (replaceFrom); agora são variantes
      const dictionary = (parsed.dictionary ?? []).map(({ replaceFrom, ...d }) => ({
        ...d,
        variants: entryVariants({ ...d, replaceFrom })
      }))
      const stats = parsed.stats ?? statsFromHistory(parsed.history ?? [])
      return { ...empty, ...parsed, settings, dictionary, stats }
    } catch (err) {
      console.error('[store] arquivo corrompido, recomeçando', err)
      renameSync(this.file, this.file + '.corrupt-' + Date.now())
      return empty
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.flush(), 300)
  }

  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.data))
    renameSync(tmp, this.file)
  }

  // ---- settings
  get settings(): Settings {
    return this.data.settings
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.data.settings = { ...this.data.settings, ...patch }
    this.scheduleSave()
    return this.data.settings
  }

  // ---- API key (criptografada com DPAPI via safeStorage)
  getApiKey(): string | null {
    return this.decrypt(this.data.apiKeyEnc)
  }

  private decrypt(value: string | null): string | null {
    if (!value) return null
    try {
      return safeStorage.decryptString(Buffer.from(value, 'base64'))
    } catch {
      return null
    }
  }

  // o endereço da agenda dá acesso a ela inteira: guardado como a chave
  getCalendarUrl(): string | null {
    return this.decrypt(this.data.calendarEnc)
  }

  setCalendarUrl(url: string): void {
    this.data.calendarEnc = url ? safeStorage.encryptString(url).toString('base64') : null
    this.scheduleSave()
  }

  setApiKey(key: string): void {
    const trimmed = key.trim()
    this.data.apiKeyEnc = trimmed
      ? safeStorage.encryptString(trimmed).toString('base64')
      : null
    this.scheduleSave()
  }

  // ---- history
  get history(): HistoryItem[] {
    return this.data.history
  }

  addHistory(item: Omit<HistoryItem, 'id'>): HistoryItem {
    const full = { ...item, id: randomUUID() }
    this.data.history.unshift(full)
    if (full.status === 'ok') recordDictation(this.data.stats, full)
    for (const h of this.data.history.splice(MAX_HISTORY)) this.removeRetryAudio(h.retryAudio)
    this.scheduleSave()
    return full
  }

  updateHistory(id: string, patch: Partial<HistoryItem>): HistoryItem | undefined {
    const item = this.data.history.find((h) => h.id === id)
    if (!item) return undefined
    const recovered = item.status === 'error' && patch.status === 'ok'
    Object.assign(item, patch)
    if (recovered) recordDictation(this.data.stats, item)
    this.scheduleSave()
    return item
  }

  deleteHistory(id: string): void {
    this.removeRetryAudio(this.data.history.find((h) => h.id === id)?.retryAudio)
    this.data.history = this.data.history.filter((h) => h.id !== id)
    this.scheduleSave()
  }

  clearHistory(): void {
    for (const h of this.data.history) this.removeRetryAudio(h.retryAudio)
    this.data.history = []
    this.scheduleSave()
  }

  saveRetryAudio(id: string, audio: ArrayBuffer): void {
    mkdirSync(this.retryDir, { recursive: true })
    const path = join(this.retryDir, `${id}.webm`)
    writeFileSync(path, Buffer.from(audio))
    this.updateHistory(id, { retryAudio: path })
  }

  /** Arquivo preso não pode impedir apagar o item nem desfazer um retry que deu certo. */
  removeRetryAudio(path: string | undefined): void {
    if (!path) return
    try {
      rmSync(path, { force: true })
    } catch (err) {
      console.warn('[store] áudio não apagado', path, err)
    }
  }

  // ---- dictionary
  get dictionary(): DictionaryEntry[] {
    return this.data.dictionary
  }

  addDictionary(entry: Omit<DictionaryEntry, 'id'>): DictionaryEntry {
    const phrase = entry.phrase.trim()
    const variants = entryVariants(entry).filter((v) => v.toLowerCase() !== phrase.toLowerCase())
    // o mesmo termo de novo só soma as variantes, em vez de duplicar a linha
    const same = this.data.dictionary.find((d) => d.phrase.trim() === phrase)
    if (same) {
      same.variants = entryVariants({ ...same, variants: [...(same.variants ?? []), ...variants] })
      this.scheduleSave()
      return same
    }
    const full: DictionaryEntry = {
      id: randomUUID(),
      phrase,
      variants,
      source: entry.source ?? 'manual',
      createdAt: Date.now()
    }
    this.data.dictionary.unshift(full)
    this.scheduleSave()
    return full
  }

  updateDictionary(id: string, patch: Partial<Pick<DictionaryEntry, 'phrase' | 'variants'>>): DictionaryEntry | null {
    const entry = this.data.dictionary.find((d) => d.id === id)
    if (!entry) return null
    if (typeof patch.phrase === 'string' && patch.phrase.trim()) entry.phrase = patch.phrase.trim()
    if (Array.isArray(patch.variants)) {
      entry.variants = entryVariants({ variants: patch.variants.filter((v) => typeof v === 'string') }).filter(
        (v) => v !== entry.phrase
      )
    }
    delete entry.replaceFrom
    this.scheduleSave()
    return entry
  }

  /** Correção vista no campo depois do ditado. */
  learn(correction: LearnedCorrection): LearnOutcome {
    const outcome = learnCorrection(this.data.dictionary, correction, (e) => ({
      ...e,
      id: randomUUID(),
      createdAt: Date.now()
    }))
    const records = (outcome.entry.learning ??= [])
    records.unshift({
      ...correction,
      timestamp: Date.now(),
      ...(outcome.kind === 'unlearned' && { undone: true as const })
    })
    this.scheduleSave()
    return outcome
  }

  deleteDictionary(id: string): void {
    this.data.dictionary = this.data.dictionary.filter((d) => d.id !== id)
    this.scheduleSave()
  }

  // ---- insights
  get insights(): Insights {
    return { stats: this.data.stats, voiceProfile: this.data.voiceProfile }
  }

  setVoiceProfile(profile: VoiceProfile): void {
    this.data.voiceProfile = profile
    this.scheduleSave()
  }

  // ---- transformações
  get transforms(): Transform[] {
    return this.data.transforms
  }

  saveTransform(transform: Omit<Transform, 'id'> & { id?: string }): Transform {
    const full: Transform = { ...transform, id: transform.id || randomUUID() }
    const index = this.data.transforms.findIndex((t) => t.id === full.id)
    if (index >= 0) this.data.transforms[index] = full
    else this.data.transforms.push(full)
    this.scheduleSave()
    return full
  }

  deleteTransform(id: string): void {
    this.data.transforms = this.data.transforms.filter((t) => t.id !== id)
    this.scheduleSave()
  }

  resetTransforms(): void {
    this.data.transforms = structuredClone(DEFAULT_TRANSFORMS)
    this.scheduleSave()
  }

  // ---- notas
  get notes(): Note[] {
    return this.data.notes
  }

  /** Reaproveita uma nota vazia, para não acumular notas em branco. */
  createNote(content = ''): Note {
    const blank = content ? undefined : this.data.notes.find((n) => !n.title.trim() && !n.content.trim())
    if (blank) return blank
    const now = Date.now()
    const note: Note = { id: randomUUID(), title: '', content, pinned: false, createdAt: now, modifiedAt: now }
    this.data.notes.unshift(note)
    this.scheduleSave()
    return note
  }

  updateNote(id: string, patch: Partial<Pick<Note, 'title' | 'content' | 'pinned'>>): Note | null {
    const note = this.data.notes.find((n) => n.id === id)
    if (!note) return null
    Object.assign(note, patch, { modifiedAt: Date.now() })
    this.scheduleSave()
    return note
  }

  deleteNote(id: string): void {
    this.data.notes = this.data.notes.filter((n) => n.id !== id)
    this.scheduleSave()
  }

  // ---- snippets
  get snippets(): Snippet[] {
    return this.data.snippets
  }

  saveSnippet(snippet: Omit<Snippet, 'id'> & { id?: string }): Snippet {
    if (snippet.id) {
      const idx = this.data.snippets.findIndex((s) => s.id === snippet.id)
      if (idx >= 0) {
        this.data.snippets[idx] = snippet as Snippet
        this.scheduleSave()
        return snippet as Snippet
      }
    }
    const full = { ...snippet, id: randomUUID() }
    this.data.snippets.unshift(full)
    this.scheduleSave()
    return full
  }

  deleteSnippet(id: string): void {
    this.data.snippets = this.data.snippets.filter((s) => s.id !== id)
    this.scheduleSave()
  }
}

let instance: Store | null = null
export function getStore(): Store {
  if (!instance) instance = new Store()
  return instance
}
