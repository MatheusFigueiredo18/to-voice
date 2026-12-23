import { randomUUID } from 'crypto'
import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeSync
} from 'fs'
import { join } from 'path'
import type { Meeting, MeetingChannel, MeetingPart } from '../shared/types'

const VALID_ID = /^[0-9a-f-]{36}$/ // ids chegam por IPC e viram caminho
const BYTES_PER_SECOND = 4000 // Opus a 32 kbps
const PART_MS = 600_000
const PART_FILE = /^(mic|system)-(\d{4})\.webm$/
const RENAME_ATTEMPTS = 4
const RENAME_RETRY_MS = 50

function defaultTitle(startedAt: number): string {
  const d = new Date(startedAt)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `Reunião de ${pad(d.getDate())}/${pad(d.getMonth() + 1)} às ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Cada reunião é uma pasta com meta.json e os áudios por parte. */
export class MeetingStore {
  private baseDir: string
  private knownParts = new Set<string>()

  constructor(baseDir: string) {
    this.baseDir = baseDir
    mkdirSync(baseDir, { recursive: true })
  }

  private metaPath(id: string): string {
    if (!VALID_ID.test(id)) throw new Error(`id de reunião inválido: ${id}`)
    return join(this.baseDir, id, 'meta.json')
  }

  /** fsync antes do rename: sem ele, uma queda de energia pode deixar o arquivo zerado. */
  private write(meeting: Meeting): void {
    const target = this.metaPath(meeting.id)
    const tmp = `${target}.tmp`
    const fd = openSync(tmp, 'w')
    try {
      writeSync(fd, JSON.stringify(meeting))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    for (let attempt = 1; ; attempt++) {
      try {
        renameSync(tmp, target)
        return
      } catch (err) {
        // antivírus pode segurar o arquivo por um instante
        const transient = ['EPERM', 'EBUSY', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '')
        if (!transient || attempt === RENAME_ATTEMPTS) throw err
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_RETRY_MS)
      }
    }
  }

  create(now: number): Meeting {
    const meeting: Meeting = {
      id: randomUUID(),
      title: defaultTitle(now),
      startedAt: now,
      durationMs: 0,
      stopped: false,
      waitingReason: null,
      analysis: { status: 'pending' },
      parts: [],
      lostChannels: []
    }
    mkdirSync(join(this.baseDir, meeting.id))
    this.write(meeting)
    return meeting
  }

  get(id: string): Meeting | null {
    try {
      return JSON.parse(readFileSync(this.metaPath(id), 'utf8')) as Meeting
    } catch {
      return null // apagada ou corrompida: nunca derruba a lista
    }
  }

  list(): Meeting[] {
    return readdirSync(this.baseDir)
      .map((id) => this.get(id))
      .filter((m): m is Meeting => m !== null)
      .sort((a, b) => b.startedAt - a.startedAt)
  }

  /** Devolve null se a reunião não existe mais, sem recriar a pasta. */
  update(id: string, change: (meeting: Meeting) => void): Meeting | null {
    const meeting = this.get(id)
    if (!meeting) return null
    change(meeting)
    this.write(meeting)
    return meeting
  }

  partPath(id: string, channel: MeetingChannel, index: number): string {
    const valid = VALID_ID.test(id) && (channel === 'mic' || channel === 'system') && Number.isInteger(index) && index > 0
    if (!valid) throw new Error('parte de reunião inválida')
    return join(this.baseDir, id, `${channel}-${String(index).padStart(4, '0')}.webm`)
  }

  /** O áudio vai sempre para o disco; o meta.json só muda quando nasce uma parte. */
  appendChunk(id: string, channel: MeetingChannel, index: number, startMs: number, data: ArrayBuffer): void {
    const file = this.partPath(id, channel, index)
    if (!existsSync(join(this.baseDir, id))) return
    appendFileSync(file, Buffer.from(data))
    const key = `${id}/${channel}/${index}`
    if (this.knownParts.has(key)) return
    this.update(id, (m) => {
      if (m.parts.some((p) => p.channel === channel && p.index === index)) return
      const part: MeetingPart = { channel, index, startMs, durationMs: 0, peak: 0, status: 'recording', attempts: 0, segments: [] }
      m.parts.push(part)
    })
    this.knownParts.add(key)
  }

  finishPart(id: string, channel: MeetingChannel, index: number, durationMs: number, peak: number): void {
    this.update(id, (m) => {
      const part = m.parts.find((p) => p.channel === channel && p.index === index)
      if (!part) return
      part.durationMs = durationMs
      part.peak = peak
      part.status = 'pending'
    })
  }

  delete(id: string): void {
    if (VALID_ID.test(id)) rmSync(join(this.baseDir, id), { recursive: true, force: true })
  }

  /** meta.json perdido numa queda de energia: remonta a reunião pelos áudios da pasta. */
  private rebuildDamaged(): void {
    for (const id of readdirSync(this.baseDir)) {
      if (!VALID_ID.test(id) || this.get(id)) continue
      const dir = join(this.baseDir, id)
      const parts = readdirSync(dir).flatMap((name): MeetingPart[] => {
        const match = PART_FILE.exec(name)
        if (!match) return []
        const index = Number(match[2])
        return [{
          channel: match[1] as MeetingChannel,
          index,
          startMs: (index - 1) * PART_MS,
          durationMs: 0,
          peak: 0,
          status: 'recording',
          attempts: 0,
          segments: []
        }]
      })
      if (parts.length === 0) continue
      const startedAt = statSync(dir).birthtimeMs
      this.write({ id, title: defaultTitle(startedAt), startedAt, durationMs: 0, stopped: false, waitingReason: null, analysis: { status: 'pending' }, parts, lostChannels: [] })
    }
  }

  /** Depois de uma queda, parte aberta entra na fila com a duração estimada pelo tamanho. */
  recoverInterrupted(): Meeting[] {
    this.rebuildDamaged()
    const interrupted = this.list().filter((m) => !m.stopped || m.parts.some((p) => p.status === 'recording'))
    return interrupted.flatMap((meeting) => {
      const fixed = this.update(meeting.id, (m) => {
        m.stopped = true
        for (const p of m.parts.filter((x) => x.status === 'recording')) {
          const file = this.partPath(m.id, p.channel, p.index)
          p.durationMs = existsSync(file) ? (statSync(file).size / BYTES_PER_SECOND) * 1000 : 0
          p.peak = 1 // pico desconhecido: não pode ser tratada como silêncio
          p.status = 'pending'
        }
        m.durationMs = Math.max(m.durationMs, ...m.parts.map((p) => p.startMs + p.durationMs))
      })
      return fixed ? [fixed] : []
    })
  }
}
