/**
 * Captura de microfone: MediaRecorder (Opus/WebM, aceito direto pela Groq) +
 * AnalyserNode para medir nível e desenhar a onda.
 */
export class Recorder {
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private startedAt = 0
  private peak = 0
  private levelBuf = new Float32Array(1024)
  readonly mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : 'audio/webm'

  get active(): boolean {
    return this.recorder !== null
  }

  async start(deviceId: string): Promise<void> {
    const audio: MediaTrackConstraints = {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio
      })
    } catch (err) {
      // microfone escolhido sumiu → tenta o padrão do sistema
      if (!deviceId) throw err
      this.stream = await navigator.mediaDevices.getUserMedia({ audio })
    }

    this.ctx = new AudioContext()
    const source = this.ctx.createMediaStreamSource(this.stream)
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 1024
    this.analyser.smoothingTimeConstant = 0.6
    source.connect(this.analyser)

    // array próprio por gravação: o recorder anterior ainda pode emitir um último
    // chunk depois do stop, e ele não pode cair na frente do cabeçalho WebM desta
    const chunks: Blob[] = []
    this.chunks = chunks
    this.peak = 0
    this.recorder = new MediaRecorder(this.stream, {
      mimeType: this.mimeType,
      audioBitsPerSecond: 32_000
    })
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    }
    this.recorder.start(250)
    this.startedAt = performance.now()
  }

  /** Nível RMS atual (0..1); também registra o pico da sessão. */
  level(): number {
    if (!this.analyser) return 0
    this.analyser.getFloatTimeDomainData(this.levelBuf)
    let sum = 0
    for (const v of this.levelBuf) sum += v * v
    const rms = Math.sqrt(sum / this.levelBuf.length)
    if (rms > this.peak) this.peak = rms
    return rms
  }

  async stop(): Promise<{ blob: Blob; durationMs: number; peak: number }> {
    const rec = this.recorder
    if (!rec) throw new Error('não está gravando')
    const durationMs = performance.now() - this.startedAt
    const done = new Promise<void>((resolve) => {
      rec.onstop = () => resolve()
    })
    rec.stop()
    await done
    this.level()
    const result = {
      blob: new Blob(this.chunks, { type: this.mimeType }),
      durationMs,
      peak: this.peak
    }
    this.release()
    return result
  }

  cancel(): void {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop()
    this.release()
  }

  private release(): void {
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.stream = null
    this.ctx = null
    this.analyser = null
    this.recorder = null
    this.chunks = []
  }
}
