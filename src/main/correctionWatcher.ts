import type { LearnedCorrection } from '../shared/types'
import { anchorPaste, editedRegion, findCorrections, type FieldAnchor } from './corrections.ts'

export interface FieldSnapshot {
  window: string
  text: string
}

export interface WatcherOptions {
  read: () => Promise<FieldSnapshot | null>
  onLearn: (corrections: LearnedCorrection[]) => void
  /** Espera o app terminar de colar antes da primeira leitura. */
  baselineDelayMs?: number
  baselineTries?: number
  /** Lê o campo no máximo uma vez por este intervalo enquanto a pessoa digita. */
  readDelayMs?: number
  /** Sem tecla por este tempo, a observação acaba. */
  idleMs?: number
  maxMs?: number
}

interface Session {
  pasted: string
  window: string | null
  anchor: FieldAnchor | null
  latest: string | null // trecho ditado como estava na última leitura válida
  readTimer: NodeJS.Timeout | null
  idleTimer: NodeJS.Timeout | null
  maxTimer: NodeJS.Timeout
  reading: boolean
  dirty: boolean // teclas chegaram durante uma leitura
}

/**
 * Observa o campo depois de um ditado colado. Lê o texto enquanto a pessoa edita
 * (só depois de teclas, nunca em loop) e, quando ela sai do campo, envia a mensagem
 * ou para de digitar, compara a última versão com o que foi colado.
 */
export class CorrectionWatcher {
  private session: Session | null = null
  private readonly opts: WatcherOptions
  private readonly baselineDelayMs: number
  private readonly baselineTries: number
  private readonly readDelayMs: number
  private readonly idleMs: number
  private readonly maxMs: number

  constructor(opts: WatcherOptions) {
    this.opts = opts
    this.baselineDelayMs = opts.baselineDelayMs ?? 350
    this.baselineTries = opts.baselineTries ?? 3
    this.readDelayMs = opts.readDelayMs ?? 200
    this.idleMs = opts.idleMs ?? 20_000
    this.maxMs = opts.maxMs ?? 120_000
  }

  get active(): boolean {
    return this.session !== null
  }

  start(pasted: string): void {
    this.finish()
    const s: Session = {
      pasted,
      window: null,
      anchor: null,
      latest: null,
      readTimer: null,
      idleTimer: null,
      maxTimer: setTimeout(() => this.finishIf(s), this.maxMs),
      reading: false,
      dirty: false
    }
    this.session = s
    this.armIdle(s)
    void this.takeBaseline(s, this.baselineTries)
  }

  private async takeBaseline(s: Session, triesLeft: number): Promise<void> {
    await new Promise((r) => setTimeout(r, this.baselineDelayMs))
    if (this.session !== s) return
    const snap = await this.opts.read()
    if (this.session !== s) return
    const anchor = snap && anchorPaste(snap.text, s.pasted)
    if (snap && anchor) {
      s.window = snap.window
      s.anchor = anchor
      if (s.dirty) this.scheduleRead(s) // a pessoa já começou a corrigir
      return
    }
    // campo sem UI Automation, senha ou foco em outro lugar: não há o que observar
    if (triesLeft > 1) void this.takeBaseline(s, triesLeft - 1)
    else this.drop(s)
  }

  /** Qualquer tecla em qualquer app. */
  keyActivity(): void {
    const s = this.session
    if (!s) return
    this.armIdle(s)
    if (!s.anchor || s.reading) {
      s.dirty = true
      return
    }
    this.scheduleRead(s)
  }

  private armIdle(s: Session): void {
    if (s.idleTimer) clearTimeout(s.idleTimer)
    s.idleTimer = setTimeout(() => {
      // uma última leitura pega o que foi digitado logo antes de parar
      void this.readNow(s).then(() => this.finishIf(s))
    }, this.idleMs)
  }

  private scheduleRead(s: Session): void {
    if (s.readTimer) return
    s.readTimer = setTimeout(() => {
      s.readTimer = null
      void this.readNow(s)
    }, this.readDelayMs)
  }

  private async readNow(s: Session): Promise<void> {
    if (this.session !== s || !s.anchor || s.reading) return
    s.reading = true
    s.dirty = false
    const snap = await this.opts.read()
    s.reading = false
    if (this.session !== s || !s.anchor) return
    if (!snap) return // leitura que falhou uma vez não encerra nada
    if (snap.window !== s.window) return this.finishIf(s)
    const region = editedRegion(snap.text, s.anchor)
    if (region === null) return this.finishIf(s) // mensagem enviada ou outro campo: vale a última leitura
    s.latest = region
    if (s.dirty) this.scheduleRead(s)
  }

  private finishIf(s: Session): void {
    if (this.session === s) this.finish()
  }

  /** Encerra a observação atual e aprende com a última versão lida do trecho. */
  finish(): void {
    const s = this.session
    if (!s) return
    this.drop(s)
    if (s.latest === null) return
    const corrections = findCorrections(s.pasted, s.latest)
    if (corrections.length > 0) this.opts.onLearn(corrections)
  }

  private drop(s: Session): void {
    if (s.readTimer) clearTimeout(s.readTimer)
    if (s.idleTimer) clearTimeout(s.idleTimer)
    clearTimeout(s.maxTimer)
    if (this.session === s) this.session = null
  }
}
