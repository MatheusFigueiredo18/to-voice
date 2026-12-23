import type { BarState, DictationMode } from '../shared/types'

export interface DictationSession {
  mode: DictationMode
  startedAt: number
  maxTimer: NodeJS.Timeout
}

/** Uma gravação por vez, mas os áudios já gravados seguem processando sem bloquear a próxima. */
export class DictationState {
  current: DictationSession | null = null
  private stopped: DictationSession[] = []
  private handling = 0

  get busy(): boolean {
    return this.current !== null || this.stopped.length + this.handling > 0
  }

  begin(session: DictationSession): boolean {
    if (this.current) return false
    this.current = session
    return true
  }

  stop(): void {
    if (this.current) this.stopped.push(this.current)
    this.current = null
  }

  cancel(): void {
    this.current = null
  }

  /** Próximo áudio a processar, na ordem da gravação. */
  take(): DictationSession | null {
    const session = this.stopped.shift() ?? null
    if (session) this.handling += 1
    return session
  }

  finish(): void {
    this.handling -= 1
  }

  barState(): BarState {
    if (this.current) return { kind: 'listening', mode: this.current.mode }
    return this.stopped.length + this.handling > 0 ? { kind: 'processing' } : { kind: 'idle' }
  }
}
