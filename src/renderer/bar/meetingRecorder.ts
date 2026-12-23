import type { MeetingChannel } from '../../shared/types'

const PART_MS = 600_000
const TIMESLICE_MS = 5000
const SAMPLE_MS = 100
const MIME_TYPE = 'audio/webm;codecs=opus'

interface Part {
  index: number
  startMs: number
  startedAt: number
  peak: number
}

/** Um canal gravado em partes de 10 minutos, cada uma um WebM válido. */
class ChannelRecorder {
  private recorders: MediaRecorder[] = []
  private part: Part | null = null
  private index = 0
  private chain: Promise<unknown> = Promise.resolve()
  private rotateTimer: ReturnType<typeof setTimeout> | undefined
  private sampleTimer: ReturnType<typeof setInterval> | undefined
  private ctx = new AudioContext()
  private analyser = this.ctx.createAnalyser()
  private samples = new Float32Array(2048)
  private id: string
  private channel: MeetingChannel
  private stream: MediaStream
  private meetingStart: number
  private ended = false

  constructor(id: string, channel: MeetingChannel, stream: MediaStream, meetingStart: number) {
    this.id = id
    this.channel = channel
    this.stream = stream
    this.meetingStart = meetingStart
    this.analyser.fftSize = 2048
    this.ctx.createMediaStreamSource(stream).connect(this.analyser)
    this.sampleTimer = setInterval(() => this.sample(), SAMPLE_MS)
    stream.getAudioTracks()[0].onended = () => {
      if (this.ended) return
      clearTimeout(this.rotateTimer)
      window.toVoice.meetingChannelLost({ id, channel, atMs: performance.now() - meetingStart })
    }
    this.startPart()
  }

  private sample(): void {
    if (!this.part) return
    this.analyser.getFloatTimeDomainData(this.samples)
    for (const v of this.samples) this.part.peak = Math.max(this.part.peak, Math.abs(v))
  }

  /** Mantém a ordem dos envios; uma falha não pode bloquear o que vem depois. */
  private enqueue(send: () => Promise<void>): void {
    this.chain = this.chain.then(send).catch((err) => console.error('[meeting] envio falhou', err))
  }

  private startPart(): void {
    const now = performance.now()
    const part: Part = { index: ++this.index, startMs: now - this.meetingStart, startedAt: now, peak: 0 }
    const recorder = new MediaRecorder(this.stream, { mimeType: MIME_TYPE, audioBitsPerSecond: 32_000 })
    // tudo preso a esta parte: pedaços atrasados do gravador anterior não contaminam a seguinte
    recorder.ondataavailable = (e) => {
      if (e.data.size === 0) return
      this.enqueue(async () =>
        window.toVoice.meetingChunk({
          id: this.id,
          channel: this.channel,
          index: part.index,
          startMs: part.startMs,
          data: await e.data.arrayBuffer()
        })
      )
    }
    recorder.onstop = () => {
      const durationMs = performance.now() - part.startedAt
      this.enqueue(() =>
        window.toVoice.meetingPartEnd({ id: this.id, channel: this.channel, index: part.index, durationMs, peak: part.peak })
      )
      this.recorders = this.recorders.filter((r) => r !== recorder)
    }
    recorder.start(TIMESLICE_MS)
    this.part = part
    this.recorders.push(recorder)
    this.rotateTimer = setTimeout(() => this.rotate(), PART_MS)
  }

  /** O novo gravador abre antes de o antigo fechar, para não perder áudio na emenda. */
  private rotate(): void {
    const previous = this.recorders[this.recorders.length - 1]
    this.startPart()
    if (previous?.state !== 'inactive') previous?.stop()
  }

  async stop(): Promise<void> {
    this.ended = true
    clearTimeout(this.rotateTimer)
    clearInterval(this.sampleTimer)
    const open = this.recorders.filter((r) => r.state !== 'inactive')
    await Promise.all(
      open.map((r) => new Promise((resolve) => {
        r.addEventListener('stop', resolve, { once: true })
        r.stop()
      }))
    )
    await this.chain
    this.stream.getTracks().forEach((t) => t.stop())
    void this.ctx.close()
  }
}

function micConstraints(deviceId: string): MediaStreamConstraints {
  const audio: MediaTrackConstraints = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  return { audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio }
}

/** Sem troca silenciosa de dispositivo: reunião só começa com os dois canais. */
export class MeetingRecorder {
  private channels: ChannelRecorder[] = []

  async start(id: string, micDeviceId: string): Promise<void> {
    const mic = await navigator.mediaDevices.getUserMedia(micConstraints(micDeviceId)).catch(() => {
      throw new Error('Não consegui abrir o microfone escolhido')
    })
    const system = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true }).catch(() => {
      mic.getTracks().forEach((t) => t.stop())
      throw new Error('Não consegui capturar o som do computador')
    })
    system.getVideoTracks().forEach((t) => {
      system.removeTrack(t)
      t.stop()
    })
    if (system.getAudioTracks().length === 0) {
      mic.getTracks().forEach((t) => t.stop())
      throw new Error('Não consegui capturar o som do computador')
    }
    const start = performance.now()
    this.channels = [new ChannelRecorder(id, 'mic', mic, start), new ChannelRecorder(id, 'system', system, start)]
  }

  async stop(): Promise<void> {
    await Promise.all(this.channels.map((c) => c.stop()))
    this.channels = []
  }
}
