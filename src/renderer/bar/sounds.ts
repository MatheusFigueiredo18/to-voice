// Sons sintetizados (sem assets): dois "blips" curtos ascendentes/descendentes.
let ctx: AudioContext | null = null

function tone(freqs: number[], gap = 0.07, volume = 0.12): void {
  ctx ??= new AudioContext()
  const now = ctx.currentTime
  freqs.forEach((f, i) => {
    const osc = ctx!.createOscillator()
    const gain = ctx!.createGain()
    osc.type = 'sine'
    osc.frequency.value = f
    const t = now + i * gap
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(volume, t + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
    osc.connect(gain).connect(ctx!.destination)
    osc.start(t)
    osc.stop(t + 0.18)
  })
}

export const sounds = {
  start: () => tone([660, 990]),
  lock: () => tone([990, 990], 0.09),
  stop: () => tone([880, 590]),
  cancel: () => tone([440, 330], 0.06, 0.08)
}
