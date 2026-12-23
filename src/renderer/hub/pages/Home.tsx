import { useEffect, useMemo, useState } from 'react'
import { AudioLines, Check, CircleDot, Copy, FileText, RotateCw, SearchX, Square, Trash2, X } from 'lucide-react'
import type { HistoryItem, Insights, MeetingSummary, Settings } from '../../../shared/types'
import { streaks, totals } from '../../../shared/stats'
import type { Page } from '../main'
import { Empty, groupByDay, hourOf, IconButton, Kbd, PageHeader, SearchField, Segmented, timeAgo, useCopied } from '../components'
import { VOICE_PROFILE_WORDS } from './Insights'

const PAGE_SIZE = 60

export function Home({ settings, go }: { settings: Settings; go: (page: Page) => void }): JSX.Element {
  const [history, setHistory] = useState<HistoryItem[] | null>(null)
  const [insights, setInsights] = useState<Insights | null>(null)
  const [meetings, setMeetings] = useState<MeetingSummary[]>([])
  const [phase, setPhase] = useState('idle')
  const [when, setWhen] = useState<'today' | 'past'>('today')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [retrying, setRetrying] = useState<string | null>(null)
  const [banner, setBanner] = useState(() => localStorage.getItem('home-banner') !== 'off')
  const [copied, copy] = useCopied()

  useEffect(() => {
    const loadMeetings = (): void => {
      void window.toVoice.listMeetings().then(setMeetings)
      void window.toVoice.meetingPhase().then(setPhase)
    }
    const loadInsights = (): void => void window.toVoice.getInsights().then(setInsights)
    void window.toVoice.listHistory().then(setHistory)
    loadMeetings()
    loadInsights()
    const offs = [
      window.toVoice.onMeetingsChanged(loadMeetings),
      window.toVoice.onHistoryAdded((item) => {
        setHistory((h) => (h?.some((x) => x.id === item.id) ? h.map((x) => (x.id === item.id ? item : x)) : [item, ...(h ?? [])]))
        loadInsights()
      })
    ]
    return () => offs.forEach((off) => off())
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? (history ?? []).filter((h) => h.finalText.toLowerCase().includes(q)) : (history ?? [])
  }, [history, query])

  if (!history || !insights) return <div className="page" />

  const today = new Date().setHours(0, 0, 0, 0)
  const shown = meetings.filter((m) => (when === 'today' ? m.startedAt >= today : m.startedAt < today)).slice(0, 4)
  const { words } = totals(insights.stats.days)
  const { current } = streaks(insights.stats.days)
  const recording = phase === 'recording' || phase === 'stopping'

  const remove = async (id: string): Promise<void> => {
    await window.toVoice.deleteHistory(id)
    setHistory((h) => (h ?? []).filter((x) => x.id !== id))
  }

  const retry = async (id: string): Promise<void> => {
    setRetrying(id)
    const error = await window.toVoice.retryHistory(id)
    setRetrying(null)
    if (error) setHistory((h) => (h ?? []).map((x) => (x.id === id ? { ...x, error } : x)))
  }

  return (
    <div className="page">
      <PageHeader title={settings.userName ? `Olá de novo, ${settings.userName}` : 'Olá de novo'} />
      <div className="home">
        <div>
          {banner && (
            <section className="banner">
              <h2>Fale em qualquer app</h2>
              <p>
                Segure <Kbd combo={settings.hotkey} />, fale e solte. O texto aparece onde o cursor estiver.
              </p>
              <IconButton
                icon={X}
                label="Fechar"
                onClick={() => {
                  localStorage.setItem('home-banner', 'off')
                  setBanner(false)
                }}
              />
            </section>
          )}

          <section className="card" aria-label="Reuniões">
            <div className="card-top">
              <Segmented options={[['today', 'Hoje'], ['past', 'Anteriores']]} value={when} onChange={setWhen} />
              <button
                type="button"
                className="btn outline sm push"
                disabled={phase === 'starting' || phase === 'stopping'}
                onClick={() => void window.toVoice.toggleMeeting()}
              >
                {recording ? <Square size={13} fill="currentColor" /> : <CircleDot size={15} />}
                {recording ? 'Parar' : 'Gravar'}
              </button>
            </div>
            <div className="card-body">
              {shown.length === 0 && <Empty icon={CircleDot} title={when === 'today' ? 'Nenhuma reunião hoje' : 'Nenhuma reunião anterior'} />}
              {shown.map((m) => (
                <div key={m.id} className="row">
                  <button type="button" className="cover" aria-label={`Abrir ${m.title}`} onClick={() => { location.hash = `meeting/${m.id}`; go('meetings') }} />
                  <span className="tile">
                    <FileText size={17} />
                  </span>
                  <div className="main">
                    <b className="ellipsis">{m.title}</b>
                    <span className="muted small">{timeAgo(m.startedAt)}</span>
                  </div>
                  {m.status === 'recording' && <i className="rec-dot" />}
                </div>
              ))}
              {meetings.length > 0 && (
                <button type="button" className="btn ghost sm muted" onClick={() => go('meetings')}>
                  Ver todas
                </button>
              )}
            </div>
          </section>

          <section className="card" aria-label="Histórico de ditados">
            {history.length > 0 ? (
              <div className="pad">
                <SearchField label="Buscar nos ditados" value={query} onChange={setQuery} />
              </div>
            ) : (
              <Empty icon={AudioLines} title="Nenhum ditado ainda">
                <textarea className="input" aria-label="Teste seu ditado" placeholder="Clique aqui, segure o atalho e fale…" />
              </Empty>
            )}
            {history.length > 0 && filtered.length === 0 && <Empty icon={SearchX} title="Nenhum ditado encontrado" />}
            <div className="card-body" style={{ marginTop: -14 }}>
              {groupByDay(filtered.slice(0, limit), (h) => h.timestamp).map(([day, items]) => (
                <div key={day}>
                  <h3 className="day" style={{ marginLeft: 12 }}>{day}</h3>
                  {items.map((h) => (
                    <div key={h.id} className="row">
                      <time>{hourOf(h.timestamp)}</time>
                      <div className="main">
                        {h.status === 'ok' ? <p>{h.finalText}</p> : <p className="err">{h.error}</p>}
                        {h.status === 'ok' && h.rawText && h.rawText !== h.finalText && (
                          <details className="muted small">
                            <summary>Transcrição original</summary>
                            <p>{h.rawText}</p>
                          </details>
                        )}
                      </div>
                      <div className={`row-actions ${h.retryAudio ? 'show' : ''}`}>
                        {h.status === 'ok' && (
                          <IconButton icon={copied === h.id ? Check : Copy} label="Copiar" onClick={() => void copy(h.id, h.finalText)} />
                        )}
                        {h.retryAudio && (
                          <button type="button" className="btn sm" disabled={retrying !== null} onClick={() => void retry(h.id)}>
                            <RotateCw size={13} className={retrying === h.id ? 'spin' : undefined} />
                            Tentar de novo
                          </button>
                        )}
                        <IconButton icon={Trash2} label="Apagar" onClick={() => void remove(h.id)} />
                      </div>
                    </div>
                  ))}
                </div>
              ))}
              {filtered.length > limit && (
                <button type="button" className="btn ghost sm muted" onClick={() => setLimit(limit + PAGE_SIZE)}>
                  Mostrar mais
                </button>
              )}
            </div>
          </section>
        </div>

        <aside className="card home-side">
          <div>
            <div className="big-stat">
              <b>{words.toLocaleString('pt-BR')}</b> palavras
            </div>
            <div className="big-stat">
              <b>{meetings.length}</b> {meetings.length === 1 ? 'reunião gravada' : 'reuniões gravadas'}
            </div>
            <div className="big-stat">
              <b>{current}</b> {current === 1 ? 'dia seguido' : 'dias seguidos'}
            </div>
          </div>
          <div>
            <b>Seu perfil de voz</b>
            <p className="small muted" style={{ margin: '4px 0 12px' }}>
              {insights.voiceProfile?.title ??
                (words >= VOICE_PROFILE_WORDS ? 'Pronto para descobrir.' : `Libera em ${(VOICE_PROFILE_WORDS - words).toLocaleString('pt-BR')} palavras.`)}
            </p>
            {words >= VOICE_PROFILE_WORDS ? (
              <button type="button" className="btn sm" onClick={() => go('insights')}>
                Ver perfil
              </button>
            ) : (
              <div className="meter">
                <i style={{ width: `${(words / VOICE_PROFILE_WORDS) * 100}%` }} />
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
