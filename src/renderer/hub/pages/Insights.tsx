import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Check, ChartColumn, Share, Sparkles } from 'lucide-react'
import type { AppCategory, DictionaryEntry, HistoryItem, Insights as Data, MeetingSummary } from '../../../shared/types'
import { addDays, CATEGORY_LABEL, dayKey, heatmap, hoursMilestone, mostUsedWord, peakHour, streaks, totals, wordsMilestone } from '../../../shared/stats'
import { Empty, IconButton, ipcMessage, PageHeader } from '../components'

export const VOICE_PROFILE_WORDS = 2000
const HEAT_WEEKS = 15
const CHART_WEEKS = 8
const TYPING_WPM = 40
const GAUGE_MAX_WPM = 200
const NO_FOLDER = 'Sem pasta'
const OTHERS = 'Outras'
const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)']

const number = (n: number): string => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const hours = (ms: number): number => ms / 3_600_000
const duration = (ms: number): string => {
  const minutes = Math.round(ms / 60_000)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim()
}

function Streak({ days }: { days: Data['stats']['days'] }): JSX.Element {
  const [offset, setOffset] = useState(0)
  const { current, longest } = streaks(days)
  const weeks = useMemo(() => heatmap(days, HEAT_WEEKS, offset), [days, offset])
  const plural = (n: number): string => `${n} ${n === 1 ? 'dia' : 'dias'}`
  return (
    <section className="card tall streak">
      <div className="card-head">
        <h2>Sequência</h2>
        <div className="actions" style={{ margin: '-6px -8px -6px 0', gap: 0 }}>
          <IconButton icon={ChevronLeft} label="Semanas anteriores" onClick={() => setOffset(offset + 1)} />
          {offset > 0 && <IconButton icon={ChevronRight} label="Semanas seguintes" onClick={() => setOffset(offset - 1)} />}
        </div>
      </div>
      <strong>{plural(current)}</strong>
      <span className="muted">Recorde: {plural(longest)}</span>
      <div className="heat" role="img" aria-label={`Dias com ditado. Sequência atual de ${plural(current)}, recorde de ${plural(longest)}.`}>
        {weeks.map((week, w) => {
          const month = week[0].date.getMonth()
          const starts = w === 0 ? weeks[1][0].date.getMonth() === month : weeks[w - 1][0].date.getMonth() !== month
          return [
            <span key={`m${w}`}>{starts && week[0].date.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</span>,
            ...week.map((d) => (
              <i
                key={d.key}
                className={`l${d.level} ${d.today ? 'today' : ''} ${d.future ? 'future' : ''}`}
                title={`${d.date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}: ${number(d.words)} palavras`}
              />
            ))
          ]
        })}
      </div>
    </section>
  )
}

const BookArt = (): JSX.Element => (
  <svg className="art" viewBox="0 0 128 92" fill="none" stroke="#1a1a1a" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <path d="M6 16 62 22 120 12 124 78 64 88 4 80Z" fill="#034f46" />
    <path d="M12 10c20-3 38 0 51 9v62c-13-8-31-10-51-8Z" fill="#ffffeb" />
    <path d="M114 8c-20-2-38 2-51 11v62c13-9 31-12 51-10Z" fill="#fff" />
    <path d="M22 26c10-1 20 0 30 4M22 38c10-1 20 0 30 4M22 50c10-1 20 0 30 4M74 30c10-4 20-5 30-5M74 42c10-4 20-5 30-5M74 54c10-4 14-4 20-4" />
    <path d="M94 6v20l6-5 6 5V7Z" fill="#ffa946" />
  </svg>
)
const RecordArt = (): JSX.Element => (
  <svg className="art" viewBox="0 0 128 92" fill="none" stroke="#1a1a1a" strokeWidth="2.6" strokeLinejoin="round" aria-hidden="true">
    <circle cx="82" cy="46" r="38" fill="#343432" stroke="#ffffeb" />
    <circle cx="82" cy="46" r="26" stroke="#71716e" strokeWidth="1.5" />
    <circle cx="82" cy="46" r="11" fill="#ffa946" />
    <path d="M8 10 74 6 78 82 12 86Z" fill="#a26ec1" />
    <path d="M11 62c14-1 26 8 28 22l-27 2Z" fill="#ffffeb" />
    <path d="M10 44c26-2 46 14 48 39l-19 1C37 70 25 61 11 62Z" fill="#84cdc1" />
    <path d="M44 18l22-1M52 27l14-1" strokeLinecap="round" />
  </svg>
)

function Speed({ wpm }: { wpm: number }): JSX.Element {
  const arc = 'M20 110a90 90 0 0 1 180 0'
  return (
    <section className="card tall speed">
      <div className="card-head">
        <h2>Velocidade</h2>
        {wpm > TYPING_WPM && <span className="note">{number(wpm / TYPING_WPM)}x</span>}
      </div>
      <div className="gauge">
        <svg viewBox="0 0 220 124" aria-hidden="true">
          <path d={arc} stroke="rgb(255 255 255 / 0.16)" />
          {wpm > 0 && (
            <path className="fill" d={arc} stroke="#9fd9cf" pathLength={100} strokeDasharray="100 200" strokeDashoffset={100 - Math.min(100, (wpm / GAUGE_MAX_WPM) * 100)} />
          )}
        </svg>
        <div>
          <b>{wpm}</b>
          <span className="note">palavras por minuto</span>
        </div>
      </div>
      <p className="note small">Digitar rende perto de {TYPING_WPM} por minuto.</p>
    </section>
  )
}

function MeetingWeeks({ meetings }: { meetings: MeetingSummary[] }): JSX.Element {
  // cor pela ordem em que a pasta surgiu: filtrar ou crescer não repinta as outras
  const folders = [...new Set([...meetings].reverse().flatMap((m) => m.folder ?? []))]
  const named = folders.slice(0, SERIES.length)
  const series = [...named, ...(folders.length > named.length ? [OTHERS] : []), NO_FOLDER]
  const color = (name: string): string => SERIES[named.indexOf(name)] ?? (name === OTHERS ? 'var(--series-other)' : 'var(--series-none)')
  const seriesOf = (m: MeetingSummary): string => (!m.folder ? NO_FOLDER : named.includes(m.folder) ? m.folder : OTHERS)

  const today = new Date()
  const weeks = Array.from({ length: CHART_WEEKS }, (_, i) => {
    const start = addDays(today, -today.getDay() - 7 * (CHART_WEEKS - 1 - i))
    const inWeek = meetings.filter((m) => m.startedAt >= start.getTime() && m.startedAt < addDays(start, 7).getTime())
    const parts = series.map((name) => ({ name, ms: inWeek.filter((m) => seriesOf(m) === name).reduce((n, m) => n + m.durationMs, 0) })).filter((p) => p.ms > 0)
    return { start, parts, ms: parts.reduce((n, p) => n + p.ms, 0) }
  })
  const max = Math.max(...weeks.map((w) => w.ms), 1)
  const used = series.filter((name) => weeks.some((w) => w.parts.some((p) => p.name === name)))

  return (
    <section className="card wide">
      <h2>Tempo em reunião por semana</h2>
      {used.length === 0 ? (
        <Empty icon={ChartColumn} title="Nenhuma reunião nas últimas 8 semanas" />
      ) : (
        <>
          <div className="weeks">
            {weeks.map((w, i) => (
              <div key={dayKey(w.start)}>
                {w.ms > 0 && <span>{duration(w.ms)}</span>}
                <div className="bar" style={{ height: `${(w.ms / max) * 76}%`, animationDelay: `${i * 40}ms` }}>
                  {w.parts.map((p) => (
                    <i key={p.name} title={`${p.name}: ${duration(p.ms)}`} style={{ flex: p.ms, background: color(p.name) }} />
                  ))}
                </div>
                <span className="axis">{w.start.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</span>
              </div>
            ))}
          </div>
          {used.length > 1 && (
            <div className="legend">
              {used.map((name) => (
                <span key={name}>
                  <i style={{ background: color(name) }} />
                  {name}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function VoiceProfile({ data, words, onCreated }: { data: Data; words: number; onCreated: () => void }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const profile = data.voiceProfile
  const locked = words < VOICE_PROFILE_WORDS

  const create = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.toVoice.createVoiceProfile()
      onCreated()
    } catch (err) {
      setError(ipcMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card wide">
      <div className="card-head">
        <h2>Perfil de voz</h2>
        {!locked && (
          <button type="button" className="btn sm" disabled={busy} title="Envia seus ditados recentes à Groq" onClick={() => void create()}>
            <Sparkles size={14} className={busy ? 'spin' : undefined} />
            {profile ? 'Atualizar' : 'Descobrir'}
          </button>
        )}
      </div>
      {profile ? (
        <>
          <p className="serif" style={{ margin: '14px 0 6px', fontSize: 34, lineHeight: '40px' }}>{profile.title}</p>
          <p className="selectable">{profile.description}</p>
          <div className="legend">
            {profile.traits.map((t) => (
              <span key={t} className="tag purple">{t}</span>
            ))}
          </div>
        </>
      ) : locked ? (
        <div style={{ marginTop: 20 }}>
          <div className="meter">
            <i style={{ width: `${(words / VOICE_PROFILE_WORDS) * 100}%` }} />
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>Libera em {number(VOICE_PROFILE_WORDS - words)} palavras.</p>
        </div>
      ) : (
        <p className="muted" style={{ marginTop: 10 }}>Descubra como você se comunica, a partir dos seus ditados recentes.</p>
      )}
      {error && <p className="err small" role="alert">{error}</p>}
    </section>
  )
}

function Usage({ stats }: { stats: Data['stats'] }): JSX.Element {
  const entries = (Object.entries(stats.categories) as [AppCategory, number][]).sort((a, b) => b[1] - a[1])
  const total = entries.reduce((n, [, words]) => n + words, 0)
  const apps = Object.keys(stats.apps).length
  return (
    <section className="card">
      <div className="card-head">
        <h2>Onde você dita</h2>
        {apps > 0 && <span className="muted small">{apps} {apps === 1 ? 'app' : 'apps'}</span>}
      </div>
      {total === 0 ? (
        <p className="muted" style={{ marginTop: 10 }}>Aparece a partir do próximo ditado.</p>
      ) : (
        <ul className="hbars">
          {entries.map(([category, words]) => (
            <li key={category} title={`${number(words)} palavras`}>
              <div>
                <span>{CATEGORY_LABEL[category]}</span>
                <span className="muted">{Math.round((words / total) * 100)}%</span>
              </div>
              <div className="meter">
                <i style={{ width: `${(words / total) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function Insights(): JSX.Element {
  const [data, setData] = useState<Data | null>(null)
  const [meetings, setMeetings] = useState<MeetingSummary[]>([])
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [dictionary, setDictionary] = useState<DictionaryEntry[]>([])
  const [copied, setCopied] = useState(false)

  const load = (): void => {
    void window.toVoice.getInsights().then(setData)
    void window.toVoice.listMeetings().then(setMeetings)
    void window.toVoice.listHistory().then((h) => setHistory(h.filter((x) => x.status === 'ok')))
    void window.toVoice.listDictionary().then(setDictionary)
  }
  useEffect(() => {
    load()
    const offs = [window.toVoice.onHistoryAdded(load), window.toVoice.onMeetingsChanged(load)]
    return () => offs.forEach((off) => off())
  }, [])

  const word = useMemo(() => mostUsedWord(history.map((h) => h.finalText)), [history])
  if (!data) return <div className="page" />

  const { words, wpm } = totals(data.stats.days)
  const meetingMs = meetings.reduce((n, m) => n + m.durationMs, 0)
  const peak = peakHour(history.map((h) => h.timestamp))
  const corrected = [...dictionary].sort((a, b) => (b.learning?.length ?? 0) - (a.learning?.length ?? 0))[0]
  const facts: [string, string | null | undefined][] = [
    ['Palavra mais usada', word],
    ['Bordão', data.voiceProfile?.catchphrase],
    ['Palavra mais corrigida', corrected?.learning?.length ? corrected.phrase : null],
    ['Horário de pico', peak === null ? null : `${peak}h às ${(peak + 1) % 24}h`]
  ]

  const share = async (): Promise<void> => {
    const { x, y, width, height } = document.querySelector('.content')!.getBoundingClientRect()
    await window.toVoice.copyInsightsImage({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) })
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="page">
      <PageHeader title="Insights">
        <button type="button" className="share" aria-label="Copiar imagem dos Insights" title="Copiar imagem" onClick={() => void share()}>
          <svg viewBox="0 0 68 68" aria-hidden="true">
            <path id="ring" d="M34 34m-25 0a25 25 0 1 1 50 0a25 25 0 1 1-50 0" fill="none" />
            <text>
              <textPath href="#ring" textLength="154">COPIAR • IMAGEM • </textPath>
            </text>
          </svg>
          {copied ? <Check size={20} /> : <Share size={18} />}
        </button>
      </PageHeader>
      <div className="insights">
        <Streak days={data.stats.days} />
        <section className="card with-art">
          <h2>Palavras ditadas</h2>
          <strong>{number(words)}</strong>
          <p className="muted">{wordsMilestone(words)}</p>
          <BookArt />
        </section>
        <Speed wpm={wpm} />
        <section className="card with-art">
          <h2>Horas no Notetaker</h2>
          <strong>{number(hours(meetingMs))}</strong>
          <p className="muted">{hoursMilestone(hours(meetingMs))}</p>
          <RecordArt />
        </section>

        <h2 className="section-title">Nas suas reuniões</h2>
        <MeetingWeeks meetings={meetings} />
        <section className="card">
          <h2>Resumo</h2>
          <dl className="facts" style={{ margin: '16px 0 0' }}>
            <div><dt>Reuniões gravadas</dt><dd>{meetings.length}</dd></div>
            <div><dt>Duração média</dt><dd>{meetings.length ? duration(meetingMs / meetings.length) : '0 min'}</dd></div>
            <div><dt>Tarefas em aberto</dt><dd>{meetings.reduce((n, m) => n + m.openTasks, 0)}</dd></div>
          </dl>
        </section>

        <h2 className="section-title">Nos seus ditados</h2>
        <VoiceProfile data={data} words={words} onCreated={load} />
        <section className="card tall">
          <dl className="facts" style={{ margin: 0 }}>
            {facts.filter(([, value]) => value).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="wide"><Usage stats={data.stats} /></div>
      </div>
    </div>
  )
}
