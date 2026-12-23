import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Ellipsis, Search, type LucideIcon } from 'lucide-react'
import logo from '../../../resources/logo.png'

export function Logo(): JSX.Element {
  return <img className="logo" src={logo} alt="To Voice" />
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }): JSX.Element {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {children && <div className="actions">{children}</div>}
    </header>
  )
}

export function Kbd({ combo }: { combo: number[] }): JSX.Element {
  const [label, setLabel] = useState('')
  const key = combo.join()
  useEffect(() => {
    void window.toVoice.hotkeyLabel(combo).then(setLabel)
  }, [key])
  return (
    <span className="kbd-group">
      {label && label.split(' + ').map((k) => <kbd key={k}>{k}</kbd>)}
    </span>
  )
}

export function Toggle({ label, checked, onChange }: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      className={`toggle ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  )
}

export function IconButton({ icon: Icon, label, onClick, spin }: {
  icon: LucideIcon
  label: string
  onClick: () => void
  spin?: boolean
}): JSX.Element {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} onClick={onClick}>
      <Icon size={17} className={spin ? 'spin' : undefined} />
    </button>
  )
}

export function SearchField({ label, value, onChange }: {
  label: string
  value: string
  onChange: (v: string) => void
}): JSX.Element {
  return (
    <div className="search">
      <Search size={15} aria-hidden="true" />
      <input className="input" type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange, children }: {
  tabs: [T, string][]
  value: T
  onChange: (v: T) => void
  children?: ReactNode
}): JSX.Element {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
      <i />
      {children && <div className="tools">{children}</div>}
    </div>
  )
}

export function Segmented<T extends string>({ options, value, onChange }: {
  options: [T, string][]
  value: T
  onChange: (v: T) => void
}): JSX.Element {
  return (
    <div className="seg">
      {options.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
      <i />
    </div>
  )
}

export interface MenuItem {
  icon: LucideIcon
  label: string
  onSelect: () => void
}

export function Menu({ label, items }: { label: string; items: MenuItem[] }): JSX.Element {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  // showPopover({ source }) já ancora o menu no botão
  const open = (): void =>
    (menu.current as unknown as { showPopover: (o: { source: HTMLElement | null }) => void }).showPopover({ source: button.current })
  return (
    <>
      <button ref={button} type="button" className="icon-btn" aria-label={label} aria-haspopup="menu" aria-controls={id} onClick={open}>
        <Ellipsis size={18} />
      </button>
      <div ref={menu} id={id} className="menu" role="menu" {...{ popover: 'auto' }}>
        {items.map(({ icon: Icon, label: text, onSelect }) => (
          <button
            key={text}
            type="button"
            role="menuitem"
            onClick={() => {
              menu.current?.hidePopover()
              onSelect()
            }}
          >
            <Icon size={15} />
            {text}
          </button>
        ))}
      </div>
    </>
  )
}

/** Janela no meio da tela. O conteúdo continua montado enquanto a saída anima. */
export function Modal({ open, onClose, className, label, children }: {
  open: boolean
  onClose: () => void
  className?: string
  label: string
  children: ReactNode
}): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const last = useRef<ReactNode>(null)
  if (open) last.current = children

  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal()
    if (!open) ref.current?.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onClose={onClose}
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      {last.current}
    </dialog>
  )
}

export function FormModal({ open, title, submit, canSubmit, onClose, onSubmit, children }: {
  open: boolean
  title: string
  submit: string
  canSubmit: boolean
  onClose: () => void
  onSubmit: () => void | Promise<void>
  children: ReactNode
}): JSX.Element {
  const send = (e: FormEvent): void => {
    e.preventDefault()
    if (canSubmit) void onSubmit()
  }
  return (
    <Modal open={open} onClose={onClose} label={title}>
      <form className="form" onSubmit={send}>
        <h2>{title}</h2>
        {children}
        <footer>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={!canSubmit}>
            {submit}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

let ask: (text: string, action: string) => Promise<boolean> = () => Promise.resolve(false)
export const confirmDialog = (text: string, action = 'Apagar'): Promise<boolean> => ask(text, action)

export function ConfirmHost(): JSX.Element {
  const [request, setRequest] = useState<{ text: string; action: string; done: (ok: boolean) => void } | null>(null)
  useEffect(() => {
    ask = (text, action) => new Promise((done) => setRequest({ text, action, done }))
  }, [])
  const answer = (ok: boolean): void => {
    request?.done(ok)
    setRequest(null)
  }
  return (
    <Modal open={request !== null} onClose={() => answer(false)} label="Confirmar">
      <div className="form">
        <h2>{request?.text}</h2>
        <footer>
          <button type="button" className="btn ghost" autoFocus onClick={() => answer(false)}>
            Cancelar
          </button>
          <button type="button" className="btn danger" onClick={() => answer(true)}>
            {request?.action}
          </button>
        </footer>
      </div>
    </Modal>
  )
}

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }): JSX.Element {
  return (
    <div className="empty">
      <Icon size={22} strokeWidth={1.7} aria-hidden="true" />
      <b role="status">{title}</b>
      {children}
    </div>
  )
}

export function HotkeyRecorder({ combo, onChange, onClear }: {
  combo: number[]
  onChange: (combo: number[]) => void
  onClear?: () => void
}): JSX.Element {
  const [recording, setRecording] = useState(false)

  const record = async (): Promise<void> => {
    setRecording(true)
    try {
      const { combo: next } = await window.toVoice.recordHotkey()
      if (next.length) onChange(next)
    } finally {
      setRecording(false)
    }
  }

  return (
    <div className="hotkey">
      {recording ? (
        <span className="recording">Pressione a combinação…</span>
      ) : combo.length > 0 ? (
        <Kbd combo={combo} />
      ) : (
        <span className="muted">Não definido</span>
      )}
      <button type="button" className="btn sm" onClick={recording ? () => void window.toVoice.cancelRecordHotkey() : () => void record()}>
        {recording ? 'Cancelar' : combo.length > 0 ? 'Alterar' : 'Definir'}
      </button>
      {!recording && onClear && combo.length > 0 && (
        <button type="button" className="btn ghost sm" onClick={onClear}>
          Remover
        </button>
      )}
    </div>
  )
}

export function timeAgo(ts: number): string {
  const diff = (Date.now() - ts) / 1000
  if (diff < 60) return 'agora'
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`
  return new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
}

export const hourOf = (ts: number): string => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

export function dayLabel(ts: number): string {
  const start = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(new Date()) - start(new Date(ts))) / 86_400_000)
  if (days === 0) return 'Hoje'
  if (days === 1) return 'Ontem'
  return new Date(ts).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', ...(days > 300 && { year: 'numeric' }) })
}

/** Agrupa itens já ordenados do mais novo para o mais antigo. */
export function groupByDay<T>(items: T[], when: (item: T) => number): [string, T[]][] {
  const groups: [string, T[]][] = []
  for (const item of items) {
    const label = dayLabel(when(item))
    const last = groups.at(-1)
    if (last?.[0] === label) last[1].push(item)
    else groups.push([label, [item]])
  }
  return groups
}

export const ipcMessage = (err: unknown): string =>
  err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '') : 'Erro'

/** Copia e mostra o retorno no próprio botão por um instante. */
export function useCopied(): [string | null, (id: string, text: string) => Promise<void>] {
  const [copied, setCopied] = useState<string | null>(null)
  return [
    copied,
    async (id, text) => {
      await navigator.clipboard.writeText(text)
      setCopied(id)
      setTimeout(() => setCopied(null), 1200)
    }
  ]
}
