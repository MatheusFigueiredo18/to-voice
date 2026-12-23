import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { BarState, MeetingBarState } from '../../shared/types'
import { MeetingRecorder } from './meetingRecorder'
import { Recorder } from './recorder'
import { sounds } from './sounds'
import './bar.css'

// peso de cada barra: o centro mexe mais que as pontas
const BARS = Array.from({ length: 18 }, (_, i) => 0.35 + 0.65 * Math.sin((Math.PI * (i + 0.5)) / 18))
const recorder = new Recorder()
const meetingRecorder = new MeetingRecorder()
let soundsOn = true

// parar ou cancelar antes de o microfone abrir espera a abertura; senão ele ficaria ligado sem dono
let recorderOps: Promise<void> = Promise.resolve()
function inOrder(op: () => Promise<void>): void {
  recorderOps = recorderOps.then(op).catch((err) => console.error('[recorder]', err))
}

/** A primeira abertura do microfone leva segundos; abrir e fechar agora poupa isso do primeiro ditado. */
function warmAudio(): void {
  void navigator.mediaDevices
    .getUserMedia({ audio: true })
    .then((stream) => stream.getTracks().forEach((t) => t.stop()))
    .catch((err) => console.warn('[recorder] aquecimento falhou', err))
}

function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const clock = `${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`
  return hours > 0 ? `${hours}:${clock}` : clock
}

function MeetingIndicator({ state, setState }: { state: MeetingBarState; setState: (s: MeetingBarState) => void }): JSX.Element | null {
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const offs = [
      window.toVoice.onMeetingBar(setState),
      window.toVoice.onMeetingStart(async ({ id, micDeviceId }) => {
        try {
          await meetingRecorder.start(id, micDeviceId)
          window.toVoice.meetingStarted()
        } catch (err) {
          window.toVoice.meetingFailed((err as Error).message)
        }
      }),
      window.toVoice.onMeetingStop(async () => {
        try {
          await meetingRecorder.stop()
        } finally {
          window.toVoice.meetingStopped()
        }
      })
    ]
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      offs.forEach((off) => off())
      clearInterval(timer)
    }
  }, [])

  if (!state.active) return null
  return (
    <div className={`rec hit ${state.alert ? 'alert' : ''}`}>
      <i />
      <span>{formatElapsed(now - state.startedAt)}</span>
      {state.alert && <b>{state.alert}</b>}
      <button type="button" className="round" aria-label="Parar gravação" onClick={() => window.toVoice.barAction('stopMeeting')}>
        <i className="square" />
      </button>
    </div>
  )
}

function Waveform(): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let raf = 0
    let level = 0
    const tick = (t: number): void => {
      // sobe rápido e desce devagar, como mola
      const target = Math.min(1, recorder.level() * 9)
      level += (target - level) * (target > level ? 0.45 : 0.12)
      Array.from(ref.current?.children ?? []).forEach((bar, i) => {
        const sway = 0.72 + 0.28 * Math.sin(t / 110 + i * 1.3)
        ;(bar as HTMLElement).style.transform = `scaleY(${0.16 + level * BARS[i] * sway * 0.84})`
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div className="wave" ref={ref}>
      {BARS.map((_, i) => (
        <span key={i} />
      ))}
    </div>
  )
}

const Icon = ({ d }: { d: string }): JSX.Element => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
)
const NOTETAKER = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'
const MIC = 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM6 11a6 6 0 0 0 12 0M12 17v4'

/** A janela deixa o clique passar; só o que tem .hit recebe o mouse. */
function useHover(): void {
  useEffect(() => {
    let over = false
    const set = (next: boolean): void => {
      if (next !== over) window.toVoice.barHover((over = next))
    }
    const move = (e: MouseEvent): void => set(e.target instanceof Element && e.target.closest('.hit') !== null)
    const leave = (): void => set(false)
    window.addEventListener('mousemove', move)
    document.documentElement.addEventListener('mouseleave', leave)
    // a barra trocou de tela sob o mouse: o main já voltou a deixar o clique passar
    const off = window.toVoice.onBarMoved(() => {
      over = false
    })
    return () => {
      off()
      window.removeEventListener('mousemove', move)
      document.documentElement.removeEventListener('mouseleave', leave)
    }
  }, [])
}

function Bar(): JSX.Element {
  const [state, setState] = useState<BarState>({ kind: 'idle' })
  const [creator, setCreator] = useState(false)
  const [meeting, setMeeting] = useState<MeetingBarState>({ active: false, startedAt: 0, alert: null })
  const stage = useRef<HTMLDivElement>(null)
  useHover()

  useEffect(
    () =>
      window.toVoice.onBarMoved(() => {
        stage.current?.animate([{ opacity: 0, translate: '0 14px' }, { opacity: 1, translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
      }),
    []
  )

  useEffect(() => {
    warmAudio()
    const offs = [
      window.toVoice.onAudioWarm(warmAudio),
      window.toVoice.onBarState((s) => {
        setState((prev) => {
          if (soundsOn && prev.kind === 'listening' && prev.mode === 'ptt' && s.kind === 'listening' && s.mode === 'handsfree') {
            sounds.lock()
          }
          return s
        })
      }),
      window.toVoice.onDictationStart(({ micDeviceId, sounds: on, creator: label }) =>
        inOrder(async () => {
          soundsOn = on
          setCreator(label)
          try {
            await recorder.start(micDeviceId)
            if (soundsOn) sounds.start()
          } catch (err) {
            console.error(err)
            window.toVoice.micError('Não consegui acessar o microfone')
          }
        })
      ),
      window.toVoice.onDictationStop(() =>
        inOrder(async () => {
          if (!recorder.active) {
            await window.toVoice.sendAudio({ audio: new ArrayBuffer(0), mimeType: recorder.mimeType, durationMs: 0, peak: 0 })
            return
          }
          if (soundsOn) sounds.stop()
          const { blob, durationMs, peak } = await recorder.stop()
          await window.toVoice.sendAudio({
            audio: await blob.arrayBuffer(),
            mimeType: recorder.mimeType,
            durationMs,
            peak
          })
        })
      ),
      window.toVoice.onDictationCancel(() =>
        inOrder(async () => {
          if (recorder.active && soundsOn) sounds.cancel()
          recorder.cancel()
        })
      )
    ]
    return () => offs.forEach((off) => off())
  }, [])

  const handsFree = state.kind === 'listening' && state.mode === 'handsfree'
  return (
    <div className="stage" ref={stage}>
      <MeetingIndicator state={meeting} setState={setMeeting} />
      {creator && state.kind === 'listening' && <span className="creator">Ditando com To Voice</span>}
      <div className={`dock ${state.kind === 'idle' || handsFree ? 'hit' : ''}`}>
      <div className={`pill ${state.kind} ${handsFree ? 'handsfree' : ''} ${state.kind === 'message' ? state.tone : ''} ${meeting.active ? 'in-meeting' : ''}`}>
        {state.kind === 'idle' && (
          <>
            <button type="button" className="tool" title="Ditar" aria-label="Começar a ditar" onClick={() => window.toVoice.barAction('start')}>
              <Icon d={MIC} />
            </button>
            {!meeting.active && (
              <button type="button" className="tool" title="Gravar reunião" aria-label="Gravar reunião" onClick={() => window.toVoice.barAction('startMeeting')}>
                <Icon d={NOTETAKER} />
              </button>
            )}
          </>
        )}
        {handsFree && (
          <button type="button" className="round" aria-label="Cancelar" onClick={() => window.toVoice.barAction('cancel')}>
            <Icon d="M7 7l10 10M17 7 7 17" />
          </button>
        )}
        {state.kind === 'listening' && <Waveform />}
        {handsFree && (
          <button type="button" className="round stop" aria-label="Terminar e colar" onClick={() => window.toVoice.barAction('stop')}>
            <i className="square" />
          </button>
        )}
        {state.kind === 'processing' && (
          <div className="dots">
            <span />
            <span />
            <span />
          </div>
        )}
        {state.kind === 'message' && <span className="msg">{state.text}</span>}
      </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Bar />)
