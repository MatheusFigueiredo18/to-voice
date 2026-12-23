import { useEffect, useMemo, useRef, useState, type FocusEvent, type FormEvent } from 'react'
import { ArrowLeft, ArrowUp, Calendar, CalendarDays, Check, CircleDot, Clock, Copy, FileDown, FileText, Folder, FolderInput, FolderOpen, NotebookPen, Pencil, SearchX, Sparkles, Square, Trash2, X } from 'lucide-react'
import type { CalendarEvent, MeetingDetail, MeetingStatus, MeetingSummary } from '../../../shared/types'
import { clock, falaCopyText } from '../../../main/meetingText'
import { NO_SUMMARY, NO_TASKS, NO_TRANSCRIPT, taskDetails } from '../../../main/meetingReport'
import { confirmDialog, Empty, FormModal, groupByDay, hourOf, IconButton, ipcMessage, Menu, PageHeader, SearchField, Tabs, useCopied } from '../components'

type Phase = 'idle' | 'starting' | 'recording' | 'stopping'

const STATUS_LABEL: Record<MeetingStatus, string> = {
  recording: 'Gravando',
  transcribing: 'Transcrevendo',
  waiting: 'Aguardando',
  done: 'Pronta',
  done_with_gaps: 'Pronta, com lacunas'
}
const isFinished = (status: MeetingStatus): boolean => status === 'done' || status === 'done_with_gaps'
const NOTES_SAVE_MS = 500

function Elapsed({ since }: { since: number }): JSX.Element {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <>{clock(Math.max(0, now - since))}</>
}

const Loading = (): JSX.Element => (
  <div role="status" aria-label="Gerando resumo e tarefas">
    {[92, 78, 85, 60].map((w) => <div key={w} className="shimmer" style={{ width: `${w}%` }} />)}
  </div>
)

function AskBar({ id }: { id: string | null }): JSX.Element {
  const [question, setQuestion] = useState('')
  const [chat, setChat] = useState<{ question: string; answer: string; failed?: boolean }[]>([])
  const [asking, setAsking] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }), [chat, asking])

  const send = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    const text = question.trim()
    if (!text || asking) return
    setAsking(text)
    setQuestion('')
    try {
      const answer = await window.toVoice.askMeetings(text, id, chat.filter((c) => !c.failed))
      setChat((c) => [...c, { question: text, answer }])
    } catch (err) {
      setChat((c) => [...c, { question: text, answer: ipcMessage(err), failed: true }])
    } finally {
      setAsking(null)
    }
  }

  const label = id ? 'Pergunte sobre esta reunião' : 'Pergunte qualquer coisa sobre suas reuniões'
  return (
    <div className="ask">
      {(chat.length > 0 || asking) && (
        <div className="answers" aria-live="polite">
          {chat.map((c, i) => (
            <div key={i}>
              <b>{c.question}</b>
              <p className={c.failed ? 'err' : undefined}>{c.answer}</p>
            </div>
          ))}
          {asking && (
            <div>
              <b>{asking}</b>
              <div className="shimmer" style={{ width: '70%' }} />
            </div>
          )}
          <div ref={end} />
        </div>
      )}
      <form onSubmit={(e) => void send(e)}>
        <input aria-label={label} placeholder={label} value={question} onChange={(e) => setQuestion(e.target.value)} />
        {chat.length > 0 && !asking && <IconButton icon={X} label="Limpar conversa" onClick={() => setChat([])} />}
        <button type="submit" className="btn primary" aria-label="Perguntar" disabled={!question.trim() || asking !== null} style={{ width: 36, padding: 0 }}>
          <ArrowUp size={17} />
        </button>
      </form>
    </div>
  )
}

function FolderModal({ meeting, folders, onClose }: {
  meeting: Pick<MeetingSummary, 'id' | 'folder'> | null
  folders: string[]
  onClose: () => void
}): JSX.Element {
  const [name, setName] = useState('')
  useEffect(() => setName(meeting?.folder ?? ''), [meeting])
  return (
    <FormModal
      open={meeting !== null}
      title="Mover para pasta"
      submit="Mover"
      canSubmit
      onClose={onClose}
      onSubmit={async () => {
        if (meeting) await window.toVoice.setMeetingFolder(meeting.id, name)
        onClose()
      }}
    >
      <label>
        Pasta
        <input className="input" autoFocus placeholder="Ex.: Clientes" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {folders.length > 0 && (
        <div className="note-chips">
          {folders.map((f) => (
            <button key={f} type="button" className="btn ghost sm" onClick={() => setName(f)}>
              <Folder size={13} />
              {f}
            </button>
          ))}
        </div>
      )}
    </FormModal>
  )
}

function MeetingNotes({ id, initial }: { id: string; initial: string }): JSX.Element {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pending = useRef<string | null>(null)
  const flush = (): void => {
    clearTimeout(timer.current)
    if (pending.current !== null) void window.toVoice.setMeetingNotes(id, pending.current)
    pending.current = null
  }
  useEffect(() => {
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [id])
  return (
    <textarea
      className="paper"
      aria-label="Minhas anotações"
      placeholder="Escreva ou dite durante a reunião. O chat também lê suas anotações."
      defaultValue={initial}
      onBlur={flush}
      onChange={(e) => {
        pending.current = e.target.value
        clearTimeout(timer.current)
        timer.current = setTimeout(flush, NOTES_SAVE_MS)
      }}
    />
  )
}

function MeetingView({ id, folders, onBack }: { id: string; folders: string[]; onBack: () => void }): JSX.Element {
  const [detail, setDetail] = useState<MeetingDetail | null>(null)
  const [tab, setTab] = useState<'summary' | 'transcript' | 'notes' | null>(null)
  const [notes, setNotes] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [exporting, setExporting] = useState(false)
  const [query, setQuery] = useState('')
  const [moving, setMoving] = useState(false)
  const [copied, copy] = useCopied()

  const load = async (): Promise<MeetingDetail | null> => {
    const d = await window.toVoice.getMeeting(id)
    if (d) setDetail(d)
    else onBack()
    return d
  }
  useEffect(() => {
    void load().then((d) => setNotes(d?.meeting.notes ?? ''))
    return window.toVoice.onMeetingsChanged(() => void load())
  }, [id])

  if (!detail || notes === null) return <div className="page" />
  const { meeting, status, transcript } = detail
  const analysis = meeting.analysis
  const finished = isFinished(status)
  const hasSpeech = transcript.some((item) => item.kind === 'fala')
  const current = tab ?? (finished ? 'summary' : 'notes')
  const q = query.trim().toLowerCase()
  const lines = q ? transcript.filter((item) => item.text.toLowerCase().includes(q)) : transcript

  const openTab = async (next: 'summary' | 'transcript' | 'notes'): Promise<void> => {
    // as anotações são salvas ao sair da aba; relê para não reabrir com o texto antigo
    if (next === 'notes') setNotes((await load())?.meeting.notes ?? '')
    setTab(next)
  }

  const saveTitle = (e: FocusEvent<HTMLInputElement>): void => {
    const title = e.target.value.trim()
    if (!title) e.target.value = meeting.title // o main ignora título vazio
    else if (title !== meeting.title) void window.toVoice.renameMeeting(id, title)
  }

  const remove = async (): Promise<void> => {
    if (!(await confirmDialog('Apagar esta reunião e o áudio?'))) return
    await window.toVoice.deleteMeeting(id)
    onBack()
  }

  const exportReport = async (format: 'text' | 'pdf'): Promise<void> => {
    setMessage('')
    setExporting(true)
    try {
      if (format === 'text') {
        await window.toVoice.copyMeetingReport(id)
        setMessage('Relatório copiado')
      } else if (await window.toVoice.exportMeetingPdf(id)) setMessage('PDF salvo')
    } catch {
      setMessage(format === 'pdf' ? 'Não foi possível salvar o PDF' : 'Não foi possível copiar o relatório')
    } finally {
      setExporting(false)
    }
  }

  const analyze = (): void => void window.toVoice.analyzeMeeting(id).catch((err) => setMessage(ipcMessage(err)))
  const canExport = finished && !exporting && analysis?.status !== 'pending'

  return (
    <div className="page narrow with-ask">
      <header className="page-header" style={{ marginBottom: 12 }}>
        <IconButton icon={ArrowLeft} label="Voltar" onClick={onBack} />
        <span style={{ flex: 1 }} />
        {message && <span className="muted small" role="status">{message}</span>}
        {status === 'recording' && (
          <button type="button" className="btn danger" onClick={() => void window.toVoice.toggleMeeting()}>
            <Square size={13} fill="currentColor" />
            Parar
          </button>
        )}
        {finished && (
          <>
            <button type="button" className="btn" disabled={!canExport} onClick={() => void exportReport('text')}>
              <Copy size={15} />
              Copiar
            </button>
            <button type="button" className="btn" disabled={!canExport} onClick={() => void exportReport('pdf')}>
              <FileDown size={15} />
              PDF
            </button>
          </>
        )}
        {status !== 'recording' && (
          <Menu
            label="Mais opções"
            items={[
              { icon: FolderInput, label: 'Mover para pasta', onSelect: () => setMoving(true) },
              { icon: Trash2, label: 'Apagar', onSelect: () => void remove() }
            ]}
          />
        )}
      </header>

      {/* sem controle: a atualização da fila não pode sobrescrever o que está sendo digitado */}
      <input className="doc-title" aria-label="Título da reunião" defaultValue={meeting.title} onBlur={saveTitle} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      <div className="doc-meta">
        <span className="tag">
          <Calendar size={12} />
          {new Date(meeting.startedAt).toLocaleString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
        </span>
        <span className="tag">
          <Clock size={12} />
          {status === 'recording' ? <Elapsed since={meeting.startedAt} /> : clock(meeting.durationMs)}
        </span>
        {meeting.folder && (
          <span className="tag">
            <Folder size={12} />
            {meeting.folder}
          </span>
        )}
        {status !== 'done' && <span className={`tag ${status === 'recording' ? '' : 'purple'}`}>{status === 'recording' && <i className="rec-dot" />}{STATUS_LABEL[status]}</span>}
        {status === 'waiting' && <span className="muted small">{meeting.waitingReason}</span>}
        {status === 'waiting' && !meeting.waitingReason?.startsWith('Aguardando') && (
          <button type="button" className="btn sm" onClick={() => void window.toVoice.retryMeetings()}>
            Tentar de novo
          </button>
        )}
      </div>

      <Tabs tabs={[['summary', 'Resumo'], ['transcript', 'Transcrição'], ['notes', 'Minhas anotações']]} value={current} onChange={(t) => void openTab(t)} />

      {current === 'summary' && (
        <div className="doc">
          {!finished && <Empty icon={Sparkles} title={status === 'recording' ? 'O resumo sai quando a gravação parar' : 'Transcrevendo o áudio'} />}
          {finished && analysis?.status === 'pending' && <Loading />}
          {finished && analysis?.status === 'error' && (
            <Empty icon={Sparkles} title={analysis.message}>
              <button type="button" className="btn" onClick={analyze}>Tentar de novo</button>
            </Empty>
          )}
          {finished && !analysis && (
            <Empty icon={Sparkles} title={hasSpeech ? 'Sem resumo ainda' : NO_TRANSCRIPT}>
              {hasSpeech && <button type="button" className="btn primary" onClick={analyze}>Gerar resumo e tarefas</button>}
            </Empty>
          )}
          {finished && analysis?.status === 'ready' && (
            <>
              <h3>Tarefas</h3>
              {analysis.tasks.length === 0 && <p className="muted">{NO_TASKS}</p>}
              {analysis.tasks.map((task, index) => (
                <label key={index} className="task">
                  <input type="checkbox" checked={Boolean(task.done)} onChange={(e) => void window.toVoice.setMeetingTaskDone(id, index, e.target.checked)} />
                  <div>
                    <b>{task.text}</b>
                    {taskDetails(task) && <div className="muted small">{taskDetails(task)}</div>}
                  </div>
                </label>
              ))}
              <h3>O que foi falado</h3>
              {analysis.summary.length === 0 ? (
                <p className="muted">{NO_SUMMARY}</p>
              ) : (
                <ul className="bullets">{analysis.summary.map((point, i) => <li key={i}>{point}</li>)}</ul>
              )}
            </>
          )}
        </div>
      )}

      {current === 'transcript' && (
        <div>
          {hasSpeech && <SearchField label="Buscar na transcrição" value={query} onChange={setQuery} />}
          {lines.length === 0 && (
            <Empty icon={q ? SearchX : FileText} title={q ? 'Nada encontrado' : finished ? NO_TRANSCRIPT : 'A transcrição aparece depois da gravação'} />
          )}
          <div style={{ marginTop: 12 }}>
            {lines.map((item) => (
              <div key={item.id} className="row">
                <time>{clock(item.startMs)}</time>
                <div className="main">
                  {item.kind === 'fala' && <span className={`speaker ${item.speaker}`}>{item.speaker === 'you' ? 'Você' : 'Outros'}</span>}
                  <p className={item.kind === 'gap' ? 'muted' : undefined}>{item.text}</p>
                </div>
                {item.kind === 'fala' && (
                  <div className="row-actions">
                    <IconButton icon={copied === item.id ? Check : Copy} label="Copiar fala" onClick={() => void copy(item.id, falaCopyText(item))} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {current === 'notes' && <MeetingNotes id={id} initial={notes} />}
      <FolderModal meeting={moving ? { id, folder: meeting.folder } : null} folders={folders} onClose={() => setMoving(false)} />
    </div>
  )
}

/** Próximas da agenda; some sem agenda conectada ou sem nada marcado. */
function Agenda(): JSX.Element | null {
  const [events, setEvents] = useState<CalendarEvent[]>([])
  useEffect(() => {
    const load = (): void => void window.toVoice.getCalendar().then((c) => setEvents(c.events))
    load()
    const timer = setInterval(load, 60_000)
    const off = window.toVoice.onCalendarChanged(load)
    return () => {
      clearInterval(timer)
      off()
    }
  }, [])
  if (events.length === 0) return null
  return (
    <section className="agenda">
      <h3 className="day">Próximas</h3>
      {events.map((e) => (
        <div key={e.id} className="row">
          <span className="tile"><CalendarDays size={17} /></span>
          <div className="main">
            <b className="ellipsis">{e.title}</b>
            <span className="muted small">
              {new Date(e.start).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} · {hourOf(e.start)}
            </span>
          </div>
          {e.url && <a className="btn sm" href={e.url} target="_blank" rel="noreferrer">Entrar</a>}
        </div>
      ))}
    </section>
  )
}

export function Meetings(): JSX.Element {
  const [meetings, setMeetings] = useState<MeetingSummary[] | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [openId, setOpenId] = useState<string | null>(() => /^#meeting\/(.+)$/.exec(location.hash)?.[1] ?? null)
  const [tab, setTab] = useState<'all' | 'folders'>('all')
  const [folder, setFolder] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [hovered, setHovered] = useState<string | null>(null)
  const [moving, setMoving] = useState<MeetingSummary | null>(null)
  const [renaming, setRenaming] = useState<MeetingSummary | null>(null)
  const [title, setTitle] = useState('')

  const refresh = async (): Promise<void> => {
    const [list, current] = await Promise.all([window.toVoice.listMeetings(), window.toVoice.meetingPhase()])
    setMeetings(list)
    setPhase(current)
  }

  useEffect(() => {
    if (location.hash) history.replaceState(null, '', location.pathname) // o atalho do Início vale uma vez
    void refresh()
    return window.toVoice.onMeetingsChanged(() => void refresh())
  }, [])

  const folders = useMemo(() => [...new Set((meetings ?? []).flatMap((m) => m.folder ?? []))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [meetings])
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (meetings ?? []).filter(
      (m) => (!folder || m.folder === folder) && (!q || [m.title, m.folder ?? '', ...m.summary].some((t) => t.toLowerCase().includes(q)))
    )
  }, [meetings, folder, query])

  if (!meetings) return <div className="page" />
  if (openId) {
    return (
      <div className="ask-wrap" style={{ height: '100%' }}>
        <MeetingView key={openId} id={openId} folders={folders} onBack={() => setOpenId(null)} />
        <AskBar id={openId} />
      </div>
    )
  }

  // o main não avisa ao entrar em starting/stopping, só ao terminar a transição
  const toggle = async (): Promise<void> => {
    await window.toVoice.toggleMeeting()
    await refresh()
  }

  const remove = async (m: MeetingSummary): Promise<void> => {
    if (await confirmDialog(`Apagar “${m.title}” e o áudio?`)) await window.toVoice.deleteMeeting(m.id)
  }

  const live = meetings.find((m) => m.status === 'recording')
  const preview = visible.find((m) => m.id === hovered) ?? visible[0]
  const recording = phase === 'recording' || phase === 'stopping'

  const row = (m: MeetingSummary): JSX.Element => (
    <div key={m.id} className="row" onMouseEnter={() => setHovered(m.id)} onFocus={() => setHovered(m.id)}>
      <button type="button" className="cover" aria-label={`Abrir ${m.title}`} onClick={() => setOpenId(m.id)} />
      <span className="tile">
        <FileText size={17} />
      </span>
      <div className="main">
        <b className="ellipsis">{m.title}</b>
        <span className="muted small">
          {hourOf(m.startedAt)}
          {m.status !== 'recording' && ` · ${clock(m.durationMs)}`}
          {m.status !== 'done' && ` · ${STATUS_LABEL[m.status]}`}
          {isFinished(m.status) && m.analysisStatus === 'pending' && ' · Gerando resumo'}
        </span>
      </div>
      {m.folder && !folder && <span className="tag">{m.folder}</span>}
      {m.openTasks > 0 && <span className="tag teal">{m.openTasks} {m.openTasks === 1 ? 'tarefa' : 'tarefas'}</span>}
      {m.status !== 'recording' && (
        <div className="row-actions">
          <Menu
            label={`Opções de ${m.title}`}
            items={[
              { icon: Pencil, label: 'Renomear', onSelect: () => { setTitle(m.title); setRenaming(m) } },
              { icon: FolderInput, label: 'Mover para pasta', onSelect: () => setMoving(m) },
              { icon: Trash2, label: 'Apagar', onSelect: () => void remove(m) }
            ]}
          />
        </div>
      )}
    </div>
  )

  return (
    <div className="notetaker">
      <div className="ask-wrap">
        <div className="page with-ask">
          <PageHeader title="Notetaker">
            {meetings.length > 0 && <SearchField label="Buscar reuniões" value={query} onChange={setQuery} />}
            <button type="button" className={`btn ${recording ? 'danger' : 'primary'}`} disabled={phase === 'starting' || phase === 'stopping'} onClick={() => void toggle()}>
              {recording ? <Square size={13} fill="currentColor" /> : <CircleDot size={16} />}
              {recording ? 'Parar' : 'Gravar reunião'}
            </button>
          </PageHeader>

          {live && (
            <section className="card pad" style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 24 }}>
              <i className="rec-dot" />
              <div style={{ flex: 1 }}>
                <b>{live.title}</b>
                <div className="muted small"><Elapsed since={live.startedAt} /></div>
              </div>
              <button type="button" className="btn" onClick={() => setOpenId(live.id)}>
                <NotebookPen size={15} />
                Anotar
              </button>
            </section>
          )}

          <Agenda />

          {meetings.length === 0 ? (
            <section className="card">
              <Empty icon={CircleDot} title="Nenhuma reunião ainda">
                <p className="muted">Grava seu microfone e o som do computador, sem entrar na chamada.</p>
              </Empty>
            </section>
          ) : (
            <>
              <Tabs tabs={[['all', 'Todas'], ['folders', 'Pastas']]} value={tab} onChange={(t) => { setTab(t); setFolder(null) }} />
              {tab === 'folders' && !folder ? (
                folders.length === 0 ? (
                  <Empty icon={FolderOpen} title="Nenhuma pasta">
                    <p className="muted">Use o menu de uma reunião para mover para uma pasta.</p>
                  </Empty>
                ) : (
                  folders.map((f) => (
                    <div key={f} className="row">
                      <button type="button" className="cover" aria-label={`Abrir pasta ${f}`} onClick={() => setFolder(f)} />
                      <span className="tile"><Folder size={17} /></span>
                      <div className="main"><b>{f}</b></div>
                      <span className="muted small">{meetings.filter((m) => m.folder === f).length}</span>
                    </div>
                  ))
                )
              ) : (
                <>
                  {folder && (
                    <button type="button" className="btn ghost sm" onClick={() => setFolder(null)}>
                      <ArrowLeft size={14} />
                      {folder}
                    </button>
                  )}
                  {visible.length === 0 && <Empty icon={SearchX} title="Nenhuma reunião encontrada" />}
                  {groupByDay(visible, (m) => m.startedAt).map(([day, items]) => (
                    <section key={day}>
                      <h3 className="day">{day}</h3>
                      {items.map(row)}
                    </section>
                  ))}
                </>
              )}
            </>
          )}
        </div>
        {meetings.length > 0 && <AskBar id={null} />}
      </div>

      <aside className="preview" aria-label="Prévia">
        {preview && (
          <div key={preview.id}>
            <h2>{preview.title}</h2>
            <p className="muted small">
              {new Date(preview.startedAt).toLocaleString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </p>
            <ul className="bullets">
              {preview.summary.slice(0, 7).map((s, i) => <li key={i}>{s}</li>)}
            </ul>
          </div>
        )}
      </aside>

      <FolderModal meeting={moving} folders={folders} onClose={() => setMoving(null)} />
      <FormModal
        open={renaming !== null}
        title="Renomear reunião"
        submit="Salvar"
        canSubmit={Boolean(title.trim())}
        onClose={() => setRenaming(null)}
        onSubmit={async () => {
          if (renaming) await window.toVoice.renameMeeting(renaming.id, title)
          setRenaming(null)
        }}
      >
        <label>
          Título
          <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
      </FormModal>
    </div>
  )
}
