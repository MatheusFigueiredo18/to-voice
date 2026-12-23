// Limites do plano gratuito da Groq (podem mudar; no plano pago, ajustar aqui).
const HOUR_LIMIT_S = 7200
const DAY_LIMIT_S = 28_800
// O restante fica reservado para o ditado.
const QUEUE_SHARE = 0.8
const MIN_BILLED_S = 10
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

export interface QuotaEntry {
  at: number
  seconds: number
}

/** Conta local dos segundos de áudio enviados à Groq, em janelas deslizantes. */
export class QuotaLedger {
  private entries: QuotaEntry[]
  private onChange: (entries: QuotaEntry[]) => void

  constructor(entries: QuotaEntry[], onChange: (entries: QuotaEntry[]) => void) {
    this.entries = entries
    this.onChange = onChange
  }

  record(seconds: number, now: number): void {
    this.entries = this.entries.filter((e) => now - e.at < DAY_MS)
    this.entries.push({ at: now, seconds: Math.max(seconds, MIN_BILLED_S) })
    this.onChange(this.entries)
  }

  /** ms até a fila poder gastar `seconds`; 0 = pode agora. */
  queueWaitMs(seconds: number, now: number): number {
    return Math.max(
      this.waitInWindow(seconds, now, HOUR_MS, HOUR_LIMIT_S * QUEUE_SHARE),
      this.waitInWindow(seconds, now, DAY_MS, DAY_LIMIT_S * QUEUE_SHARE)
    )
  }

  private waitInWindow(seconds: number, now: number, windowMs: number, limit: number): number {
    const live = this.entries.filter((e) => now - e.at < windowMs).sort((a, b) => a.at - b.at)
    let used = live.reduce((sum, e) => sum + e.seconds, 0)
    if (used + seconds <= limit) return 0
    for (const e of live) {
      used -= e.seconds
      if (used + seconds <= limit) return e.at + windowMs - now
    }
    return windowMs
  }
}
