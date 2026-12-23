import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppWindow, ArrowLeft, Check, Copy, Pin, PinOff, Plus, SearchX, StickyNote, Trash2 } from 'lucide-react'
import type { Note, Settings } from '../../../shared/types'
import { filterNotes, noteLabel, sortNotes } from '../../../shared/notes'
import { confirmDialog, Empty, IconButton, ipcMessage, Kbd, PageHeader, SearchField, timeAgo, useCopied } from '../components'

const SAVE_DELAY_MS = 500
const SUGGESTIONS: [string, string][] = [
  ['Corrigir', 'Corrija ortografia, gramática e pontuação, sem mudar o sentido.'],
  ['Mais formal', 'Reescreva em tom formal e profissional.'],
  ['Mais curto', 'Deixe o texto mais curto, mantendo as informações importantes.'],
  ['Em lista', 'Organize o conteúdo em uma lista com marcadores.'],
  ['Resumir', 'Resuma em poucas frases.']
]

function NoteEditor({ id, onDeleted, onBack }: { id: string; onDeleted?: () => void; onBack?: () => void }): JSX.Element | null {
  const [note, setNote] = useState<Note | null>(null)
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [undo, setUndo] = useState<string | null>(null)
  const [copied, copy] = useCopied()
  const pending = useRef<{ id: string; title: string; content: string } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const textarea = useRef<HTMLTextAreaElement>(null)

  const flush = useCallback((): void => {
    clearTimeout(timer.current)
    if (!pending.current) return
    const { id: noteId, title, content } = pending.current
    pending.current = null
    void window.toVoice.saveNote(noteId, { title, content })
  }, [])

  const load = useCallback(async (): Promise<void> => {
    if (pending.current) return // edição em andamento vence a cópia da outra janela
    const found = (await window.toVoice.listNotes()).find((n) => n.id === id) ?? null
    if (!pending.current) setNote(found)
  }, [id])

  useEffect(() => {
    setUndo(null)
    setError('')
    void load()
    window.addEventListener('blur', flush)
    window.addEventListener('pagehide', flush)
    const off = window.toVoice.onNotesChanged(() => void load())
    return () => {
      off()
      window.removeEventListener('blur', flush)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [id, load, flush])

  const change = (patch: Partial<Pick<Note, 'title' | 'content'>>): void => {
    if (!note) return
    const next = { ...note, ...patch }
    setNote(next)
    pending.current = { id: note.id, title: next.title, content: next.content }
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, SAVE_DELAY_MS)
  }

  const transform = async (text: string): Promise<void> => {
    if (!note?.content.trim() || !text.trim() || busy) return
    setBusy(true)
    setError('')
    const before = note.content
    try {
      change({ content: await window.toVoice.transformNote(before, text) })
      setUndo(before)
      setInstruction('')
    } catch (err) {
      setError(ipcMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (!note) return null

  const togglePin = async (): Promise<void> => {
    flush()
    await window.toVoice.saveNote(note.id, { pinned: !note.pinned })
    setNote({ ...note, pinned: !note.pinned })
  }

  const remove = async (): Promise<void> => {
    if (!(await confirmDialog('Apagar esta nota?'))) return
    pending.current = null
    clearTimeout(timer.current)
    await window.toVoice.deleteNote(note.id)
    onDeleted?.()
  }

  return (
    <div className="note-editor">
      <div className="note-top">
        {onBack && <IconButton icon={ArrowLeft} label="Voltar" onClick={onBack} />}
        <input
          className="doc-title"
          placeholder="Sem título"
          aria-label="Título da nota"
          value={note.title}
          onChange={(e) => change({ title: e.target.value })}
        />
        <IconButton icon={copied ? Check : Copy} label="Copiar" onClick={() => void copy(note.id, note.content)} />
        <IconButton icon={note.pinned ? PinOff : Pin} label={note.pinned ? 'Desafixar' : 'Fixar'} onClick={() => void togglePin()} />
        {onBack && <IconButton icon={AppWindow} label="Abrir em janela" onClick={() => { flush(); void window.toVoice.openNoteWindow(note.id) }} />}
        <IconButton icon={Trash2} label="Apagar" onClick={() => void remove()} />
      </div>
      <textarea
        ref={textarea}
        className="note-body"
        autoFocus
        aria-label="Conteúdo da nota"
        placeholder="Escreva ou segure o atalho para ditar…"
        value={note.content}
        readOnly={busy}
        onChange={(e) => change({ content: e.target.value })}
      />
      <div className="note-ai">
        <div className="note-chips">
          {SUGGESTIONS.map(([label, text]) => (
            <button key={label} className="btn ghost sm" disabled={busy || !note.content.trim()} onClick={() => void transform(text)}>
              {label}
            </button>
          ))}
          {undo !== null && (
            <button
              className="btn ghost sm"
              disabled={busy}
              onClick={() => {
                change({ content: undo })
                setUndo(null)
              }}
            >
              Desfazer
            </button>
          )}
        </div>
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault()
            void transform(instruction)
          }}
        >
          <input
            className="input"
            placeholder="Peça uma mudança no texto…"
            aria-label="Instrução para a IA"
            value={instruction}
            disabled={busy}
            onChange={(e) => setInstruction(e.target.value)}
          />
          <button className="btn primary" type="submit" disabled={busy || !instruction.trim() || !note.content.trim()}>
            {busy ? 'Aplicando…' : 'Aplicar'}
          </button>
        </form>
        {error && <p className="err small">{error}</p>}
      </div>
    </div>
  )
}

/** Janela rápida: abre a nota indicada, ou a mais recente. */
export function QuickNote(): JSX.Element | null {
  const [id, setId] = useState<string | null>(location.hash.split('/')[1] ?? null)

  const openLatest = useCallback(async (): Promise<void> => {
    const [latest] = sortNotes(await window.toVoice.listNotes())
    setId((latest ?? (await window.toVoice.createNote())).id)
  }, [])

  useEffect(() => {
    if (!id) void openLatest()
    return window.toVoice.onNoteOpen(setId)
  }, [id, openLatest])

  if (!id) return null
  return (
    <div className="quick-note">
      <div className="drag" />
      <NoteEditor key={id} id={id} onDeleted={() => void openLatest()} />
    </div>
  )
}

export function Notes({ settings }: { settings: Settings }): JSX.Element {
  const [notes, setNotes] = useState<Note[]>([])
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    setNotes(await window.toVoice.listNotes())
  }, [])

  useEffect(() => {
    void refresh()
    return window.toVoice.onNotesChanged(() => void refresh())
  }, [refresh])

  const visible = useMemo(() => filterNotes(sortNotes(notes), query), [notes, query])

  const create = async (): Promise<void> => {
    const note = await window.toVoice.createNote()
    setQuery('')
    await refresh()
    setOpenId(note.id)
  }

  if (openId) {
    return (
      <div key={openId} className="page">
        <NoteEditor id={openId} onBack={() => setOpenId(null)} onDeleted={() => setOpenId(null)} />
      </div>
    )
  }

  return (
    <div className="page narrow">
      <PageHeader title="Bloco de notas">
        {notes.length > 0 && <SearchField label="Buscar" value={query} onChange={setQuery} />}
        <button type="button" className="btn primary" onClick={() => void create()}>
          <Plus size={16} />
          Nova nota
        </button>
      </PageHeader>

      <section className="banner">
        <h2>
          Para as ideias que ainda <em>não têm lugar</em>
        </h2>
        <p>
          {settings.notesHotkey.length > 0 ? (
            <>Abra de qualquer app com <Kbd combo={settings.notesHotkey} />.</>
          ) : (
            'Escreva ou dite, e peça à IA para organizar.'
          )}
        </p>
      </section>

      {visible.length === 0 ? (
        <Empty icon={query ? SearchX : StickyNote} title={query ? 'Nenhuma nota encontrada' : 'Nenhuma nota ainda'} />
      ) : (
        <div className="notes-grid">
          {visible.map((n) => (
            <button key={n.id} type="button" className="note-card" onClick={() => setOpenId(n.id)}>
              <b className="ellipsis">{noteLabel(n)}</b>
              <p>{n.content}</p>
              <span className="muted small">
                {n.pinned && <Pin size={11} aria-label="Fixada" />} {timeAgo(n.modifiedAt)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
