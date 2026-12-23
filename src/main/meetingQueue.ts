import { keepSegment, LIMIT_REASON, stripMeetingPromptLeak } from './meetingText.ts'
import type { MeetingStore } from './meetings'
import type { QuotaLedger } from './quota'
import type { Meeting, MeetingPart } from '../shared/types'

// só silêncio quase absoluto: enviar à toa custa limite, pular fala baixa perde a conversa
const SILENT_PEAK = 0.003
const MAX_PART_S = 600
const MAX_INVALID_ATTEMPTS = 3
const DICTATION_POLL_MS = 1000
const DEFAULT_RETRY_MS = 60_000

export interface RawSegment {
  start: number
  end: number
  text: string
  no_speech_prob: number
}

interface Deps {
  store: MeetingStore
  quota: QuotaLedger
  transcribe: (id: string, part: MeetingPart) => Promise<RawSegment[]>
  fixText: (text: string) => string
  isDictating: () => boolean
  onChange: (id: string) => void
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** Transcreve uma parte por vez, respeitando o limite da Groq e dando prioridade ao ditado. */
export class MeetingQueue {
  private deps: Deps
  private now: () => number
  private sleep: (ms: number) => Promise<void>
  private running = false
  private idle: Promise<void> = Promise.resolve()
  private offline = new Set<string>() // sem rede: só volta no próximo kick
  private held = new Set<string>() // aguardando Descartar/Manter

  constructor(deps: Deps) {
    this.deps = deps
    this.now = deps.now ?? Date.now
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  kick(): void {
    this.offline.clear()
    if (this.running) return
    this.running = true
    this.idle = this.loop().finally(() => {
      this.running = false
    })
  }

  whenIdle(): Promise<void> {
    return this.idle
  }

  hold(id: string): void {
    this.held.add(id)
  }

  release(id: string): void {
    this.held.delete(id)
    this.kick()
  }

  private next(): { meeting: Meeting; part: MeetingPart } | null {
    for (const meeting of this.deps.store.list().reverse()) {
      if (!meeting.stopped || this.offline.has(meeting.id) || this.held.has(meeting.id)) continue
      const part = meeting.parts.filter((p) => p.status === 'pending').sort((a, b) => a.startMs - b.startMs)[0]
      if (part) return { meeting, part }
    }
    return null
  }

  private update(id: string, part: MeetingPart, change: (p: MeetingPart) => void, reason: string | null = null): void {
    this.deps.store.update(id, (m) => {
      m.waitingReason = reason
      const target = m.parts.find((p) => p.channel === part.channel && p.index === part.index)
      if (target) change(target)
    })
    this.deps.onChange(id)
  }

  private async loop(): Promise<void> {
    for (let job = this.next(); job; job = this.next()) {
      try {
        await this.process(job.meeting.id, job.part)
      } catch (err) {
        console.error('[meetings] erro na fila', err)
        this.offline.add(job.meeting.id) // erro de disco: esta reunião espera o próximo kick
        this.deps.onChange(job.meeting.id)
      }
    }
  }

  private async process(id: string, part: MeetingPart): Promise<void> {
    if (part.peak < SILENT_PEAK) {
      this.update(id, part, (p) => { p.status = 'skipped' })
      return
    }
    if (this.deps.isDictating()) {
      await this.sleep(DICTATION_POLL_MS)
      return
    }
    // duração pode vir inflada por suspensão do PC; uma parte nunca passa de 10 min
    const seconds = Math.min(part.durationMs / 1000, MAX_PART_S)
    const wait = this.deps.quota.queueWaitMs(seconds, this.now())
    if (wait > 0) {
      this.update(id, part, () => {}, LIMIT_REASON)
      await this.sleep(wait)
      return
    }
    await this.send(id, part, seconds)
  }

  private async send(id: string, part: MeetingPart, seconds: number): Promise<void> {
    try {
      const raw = await this.deps.transcribe(id, part)
      this.deps.quota.record(seconds, this.now())
      const segments = raw
        .filter((s) => keepSegment(s.no_speech_prob))
        .map((s) => ({ ...s, text: stripMeetingPromptLeak(s.text.replace(/^[\s.,;:!?]+/u, '').trimEnd()) }))
        .filter((s) => s.text)
        .map((s) => ({
          startMs: part.startMs + s.start * 1000,
          endMs: part.startMs + s.end * 1000,
          text: this.deps.fixText(s.text)
        }))
        .filter((s) => s.text)
      this.update(id, part, (p) => {
        p.segments = segments
        p.status = 'done'
      })
    } catch (err) {
      const { status, retryAfterSec, message } = err as Error & { status?: number; retryAfterSec?: number }
      if (status === 429) {
        this.update(id, part, () => {}, LIMIT_REASON)
        await this.sleep(retryAfterSec ? retryAfterSec * 1000 : DEFAULT_RETRY_MS)
      } else if (status === 400) {
        this.update(id, part, (p) => {
          p.attempts += 1
          if (p.attempts >= MAX_INVALID_ATTEMPTS) p.status = 'failed'
        })
      } else {
        this.offline.add(id)
        this.update(id, part, () => {}, message)
      }
    }
  }
}
