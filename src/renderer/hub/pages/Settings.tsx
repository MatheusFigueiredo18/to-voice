import { useEffect, useState, type ReactNode } from 'react'
import { Braces, Cable, Check, CircleDot, Copy, Keyboard, Laptop, Plug, ShieldCheck, SlidersHorizontal, Sparkles, X, type LucideIcon } from 'lucide-react'
import type { CalendarState, McpClient, McpInfo, Settings, Theme, Transform } from '../../../shared/types'
import { hotkeyConflict, type HotkeyField } from '../hotkeyConflict'
import { confirmDialog, HotkeyRecorder, IconButton, ipcMessage, Modal, SearchField, Toggle, useCopied } from '../components'

export const LANGUAGES: [string, string][] = [
  ['auto', 'Detectar automaticamente'],
  ['pt', 'Português'],
  ['en', 'Inglês'],
  ['es', 'Espanhol'],
  ['fr', 'Francês'],
  ['de', 'Alemão'],
  ['it', 'Italiano'],
  ['ja', 'Japonês'],
  ['zh', 'Chinês']
]

const TRANSCRIPTION_MODELS = ['whisper-large-v3-turbo', 'whisper-large-v3']
const FORMATTING_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b']

export function ApiKeyField({ onSaved }: { onSaved?: () => void }): JSX.Element {
  const [has, setHas] = useState(false)
  const [value, setValue] = useState('')
  const [status, setStatus] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.toVoice.hasApiKey().then(setHas)
  }, [])

  const save = async (): Promise<void> => {
    setBusy(true)
    setStatus(null)
    try {
      await window.toVoice.setApiKey(value)
      setHas(Boolean(value.trim()))
      setValue('')
      setStatus({ tone: 'ok', text: value.trim() ? 'Chave válida e salva.' : 'Chave removida.' })
      onSaved?.()
    } catch (err) {
      setStatus({ tone: 'err', text: ipcMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="apikey">
      <div className="inline">
        <input
          className="input"
          type="password"
          placeholder={has ? '•••••••••••• (chave salva)' : 'gsk_…'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
        />
        <button className="btn primary" disabled={busy || (!value && !has)} onClick={() => void save()}>
          {busy ? 'Validando…' : value || !has ? 'Salvar' : 'Remover'}
        </button>
      </div>
      {status && <p role="status" className={`small ${status.tone}`}>{status.text}</p>}
      <p className="muted small">
        Crie uma chave gratuita em{' '}
        <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer">
          console.groq.com/keys
        </a>
        . Fica criptografada neste computador.
      </p>
    </div>
  )
}

/** Endereço secreto da agenda: o To Voice só lê, sem login. */
function CalendarField(): JSX.Element {
  const [state, setState] = useState<CalendarState | null>(null)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const load = (): void => void window.toVoice.getCalendar().then(setState)
    load()
    return window.toVoice.onCalendarChanged(load)
  }, [])

  const save = async (url: string): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.toVoice.setCalendar(url)
      setValue('')
    } catch (err) {
      setError(ipcMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const problem = error || state?.error
  return (
    <div className="apikey">
      {state?.connected ? (
        <div className="inline connected">
          <span className="ok small"><Check size={15} /> Conectada</span>
          <button type="button" className="btn" disabled={busy} onClick={() => void save('')}>Desconectar</button>
        </div>
      ) : (
        <div className="inline">
          <input className="input" type="password" aria-label="Endereço da agenda" placeholder="https://…/basic.ics" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && value && void save(value)} />
          <button type="button" className="btn primary" disabled={busy || !value.trim()} onClick={() => void save(value)}>{busy ? 'Conectando…' : 'Conectar'}</button>
        </div>
      )}
      {problem && <p className="err small" role="alert">{problem}</p>}
    </div>
  )
}

type Section = 'general' | 'system' | 'shortcuts' | 'notetaker' | 'code' | 'ai' | 'connectors' | 'mcp' | 'data'
type ToggleField = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

const SECTIONS: [Section, string, LucideIcon][] = [
  ['general', 'Geral', SlidersHorizontal],
  ['system', 'Sistema', Laptop],
  ['shortcuts', 'Atalhos', Keyboard],
  ['notetaker', 'Notetaker', CircleDot],
  ['code', 'Vibe coding', Braces],
  ['ai', 'Inteligência', Sparkles],
  ['connectors', 'Conectores', Cable],
  ['mcp', 'MCP', Plug],
  ['data', 'Dados', ShieldCheck]
]

interface Item {
  section: Section
  title: string
  hint?: string
  control: ReactNode
}

export function SettingsModal({ open, settings, onClose, onTheme, onTutorial }: {
  open: boolean
  settings: Settings
  onClose: () => void
  onTutorial: () => void
  onTheme: (theme: Theme) => void
}): JSX.Element {
  return (
    <Modal open={open} onClose={onClose} className="settings" label="Configurações">
      <SettingsBody settings={settings} onClose={onClose} onTheme={onTheme} onTutorial={onTutorial} />
    </Modal>
  )
}

function SettingsBody({ settings, onClose, onTheme, onTutorial }: { settings: Settings; onClose: () => void; onTutorial: () => void; onTheme: (theme: Theme) => void }): JSX.Element {
  const [section, setSection] = useState<Section>('general')
  const [query, setQuery] = useState('')
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [transforms, setTransforms] = useState<Transform[]>([])
  const [version, setVersion] = useState('')
  const [error, setError] = useState('')
  const [mcp, setMcp] = useState<McpInfo | null>(null)
  const [done, setDone] = useState('')
  const [copied, copy] = useCopied()
  const set = (patch: Partial<Settings>): void => void window.toVoice.setSettings(patch)

  const setHotkey = (field: HotkeyField, combo: number[]): void => {
    const taken = hotkeyConflict(combo, settings, transforms, field)
    setError(taken ? 'Esse atalho já está em uso em outra ação.' : '')
    if (!taken) set({ [field]: combo })
  }

  useEffect(() => {
    const load = async (): Promise<void> => {
      try {
        // pede permissão uma vez para os nomes dos dispositivos aparecerem
        const s = await navigator.mediaDevices.getUserMedia({ audio: true })
        s.getTracks().forEach((t) => t.stop())
      } catch {
        /* sem microfone */
      }
      const devices = await navigator.mediaDevices.enumerateDevices()
      setMics(devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'))
    }
    void load()
    void window.toVoice.version().then(setVersion)
    void window.toVoice.listTransforms().then(setTransforms)
    void window.toVoice.getMcp().then(setMcp)
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])

  const toggle = (field: ToggleField, title: string): ReactNode => (
    <Toggle label={title} checked={settings[field]} onChange={(v) => set({ [field]: v })} />
  )
  const hotkey = (field: HotkeyField): ReactNode => (
    <HotkeyRecorder combo={settings[field]} onChange={(c) => setHotkey(field, c)} onClear={field === 'hotkey' ? undefined : () => set({ [field]: [] })} />
  )
  const select = (label: string, value: string, options: [string, string][], onChange: (v: string) => void): ReactNode => (
    <select className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map(([id, name]) => (
        <option key={id} value={id}>{name}</option>
      ))}
    </select>
  )
  const option = (section: Section, field: ToggleField, title: string, hint?: string): Item => ({ section, title, hint, control: toggle(field, title) })
  const run = async (action: () => Promise<void>): Promise<void> => {
    setError('')
    setDone('')
    try {
      await action()
    } catch (err) {
      setError(ipcMessage(err))
    }
  }
  const app = (client: McpClient, title: string): Item => {
    const status = mcp?.clients[client] ?? 'missing'
    const change = (on: boolean): void =>
      void run(async () => {
        setMcp(await window.toVoice.setMcp(client, on))
        setDone(`Pronto. Feche e abra o ${title} para valer.`)
      })
    return {
      section: 'mcp',
      title,
      control:
        status === 'missing' ? (
          <span className="muted small">Não instalado</span>
        ) : (
          <button type="button" className={`btn ${status === 'added' ? '' : 'primary'}`} aria-label={`${status === 'added' ? 'Remover' : 'Adicionar'} ${title}`} onClick={() => change(status !== 'added')}>
            {status === 'added' ? 'Remover' : 'Adicionar'}
          </button>
        )
    }
  }
  const copyRow = (title: string, hint: string, text: string | undefined): Item => ({
    section: 'mcp',
    title,
    hint,
    control: (
      <button type="button" className="btn" aria-label={`Copiar ${title}`} disabled={!text} onClick={() => void copy(title, text!)}>
        {copied === title ? <Check size={15} /> : <Copy size={15} />}
        {copied === title ? 'Copiado' : 'Copiar'}
      </button>
    )
  })
  const models = (list: string[]): [string, string][] => list.map((m) => [m, m.replace(/^.*\//, '')])

  const items: Item[] = [
    { section: 'general', title: 'Seu nome', control: <input className="input" aria-label="Seu nome" defaultValue={settings.userName} onBlur={(e) => set({ userName: e.target.value.trim() })} /> },
    { section: 'general', title: 'Tema', control: select('Tema', settings.theme, [['system', 'Igual ao Windows'], ['light', 'Claro'], ['dark', 'Escuro']], (v) => onTheme(v as Theme)) },
    { section: 'general', title: 'Idioma do ditado', control: select('Idioma do ditado', settings.language, LANGUAGES, (language) => set({ language })) },
    { section: 'general', title: 'Microfone', control: select('Microfone', settings.micDeviceId, [['', 'Padrão do sistema'], ...mics.map((m): [string, string] => [m.deviceId, m.label || 'Microfone'])], (micDeviceId) => set({ micDeviceId })) },
    { section: 'general', title: 'Tamanho da tela', control: select('Tamanho da tela', String(settings.zoom), [['0.9', '90%'], ['1', '100%'], ['1.1', '110%'], ['1.25', '125%']], (v) => set({ zoom: Number(v) })) },
    { section: 'general', title: 'Assinatura de e-mail', hint: 'Entra no fim dos ditados feitos em e-mails.', control: <textarea className="input" rows={2} aria-label="Assinatura de e-mail" defaultValue={settings.emailSignature} onBlur={(e) => set({ emailSignature: e.target.value.trim() })} /> },
    { section: 'general', title: 'Ao abrir o bloco de notas', control: select('Ao abrir o bloco de notas', settings.notesOpen, [['last', 'Continuar na última nota'], ['pinned', 'Abrir a nota fixada'], ['new', 'Criar uma nota']], (v) => set({ notesOpen: v as Settings['notesOpen'] })) },
    option('system', 'openAtLogin', 'Iniciar com o Windows'),
    option('system', 'showBar', 'Barra sempre visível', 'Desligada, aparece só durante o ditado.'),
    option('system', 'soundsEnabled', 'Sons'),
    option('system', 'muteWhileDictating', 'Silenciar o computador ao ditar'),
    option('system', 'pressEnterCommand', 'Comando “aperte enter”', 'Dito no fim do ditado, envia a mensagem.'),
    option('system', 'milestones', 'Avisar marcos', 'Total de palavras e dias seguidos.'),
    option('system', 'typingReminder', 'Lembrar de ditar', 'Aparece na barra quando você digita muito.'),
    option('system', 'creatorMode', 'Modo criador', 'Mostra “Ditando com To Voice” em cima da barra.'),
    option('system', 'hideFromCapture', 'Esconder ao compartilhar a tela', 'Barra, avisos e bloco de notas somem de prints e chamadas.'),
    option('system', 'externalLinks', 'Outros apps podem iniciar', 'Links tovoice://ditar, tovoice://reuniao e tovoice://notas. Sites também conseguem abrir.'),
    { section: 'shortcuts', title: 'Segurar para falar', hint: 'Solte para colar, Esc cancela. Com tecla comum, o toque rápido digita.', control: hotkey('hotkey') },
    { section: 'shortcuts', title: 'Mãos livres', hint: 'Um toque começa, outro para. Igual ao de segurar, vira toque duplo.', control: hotkey('handsFreeHotkey') },
    { section: 'shortcuts', title: 'Abrir bloco de notas', control: hotkey('notesHotkey') },
    { section: 'shortcuts', title: 'Colar último ditado', control: <span className="kbd-group"><kbd>Alt</kbd><kbd>Shift</kbd><kbd>Z</kbd></span> },
    { section: 'notetaker', title: 'Atalho para gravar', hint: 'Um toque começa, outro para. A tecla deixa de funcionar nos outros apps.', control: hotkey('meetingHotkey') },
    { section: 'notetaker', title: 'Ao entrar em uma chamada', hint: 'Percebe quando Zoom, Teams, Meet e outros usam o microfone.', control: select('Ao entrar em uma chamada', settings.detectMeetings, [['ask', 'Perguntar se grava'], ['start', 'Gravar sozinho'], ['off', 'Não fazer nada']], (v) => set({ detectMeetings: v as Settings['detectMeetings'] })) },
    option('notetaker', 'autoEndMeeting', 'Parar quando a chamada acabar'),
    { section: 'notetaker', title: 'Duração máxima', control: select('Duração máxima', String(settings.meetingMaxMinutes), [['30', '30 minutos'], ['60', '1 hora'], ['120', '2 horas'], ['180', '3 horas'], ['240', '4 horas']], (v) => set({ meetingMaxMinutes: Number(v) })) },
    option('notetaker', 'openSummary', 'Abrir o resumo quando ficar pronto'),
    { section: 'notetaker', title: 'Avisar antes da reunião', hint: 'Precisa da agenda em Conectores.', control: select('Avisar antes da reunião', String(settings.calendarNotice), [['-1', 'Nunca'], ['0', 'Na hora'], ['1', '1 minuto antes'], ['2', '2 minutos antes'], ['5', '5 minutos antes']], (v) => set({ calendarNotice: Number(v) })) },
    option('code', 'variableRecognition', 'Reconhecer nomes do código', 'Lê o arquivo aberto no VS Code, Cursor, Windsurf ou Devin e acerta a grafia das variáveis que você falar.'),
    option('code', 'fileTagging', 'Marcar arquivos', 'Diga “index ponto ts” e sai @index.ts.'),
    { section: 'connectors', title: 'Agenda', hint: 'No Google Agenda: Configurações, sua agenda, “Endereço secreto no formato iCal”. No Outlook: Calendários compartilhados, Publicar, ICS.', control: <CalendarField /> },
    app('claude', 'Claude'),
    app('cursor', 'Cursor'),
    copyRow('Claude Code', 'Cole o comando no terminal.', mcp?.claudeCode),
    copyRow('Codex', 'Cole o comando no terminal.', mcp?.codex),
    copyRow('Outros apps', 'Configuração em JSON.', mcp?.json),
    { section: 'ai', title: 'Chave da Groq', control: <ApiKeyField /> },
    { section: 'ai', title: 'Modelo de transcrição', control: select('Modelo de transcrição', settings.transcriptionModel, models(TRANSCRIPTION_MODELS), (transcriptionModel) => set({ transcriptionModel })) },
    { section: 'ai', title: 'Modelo de texto', hint: 'Limpeza, resumos, transformações e perguntas.', control: select('Modelo de texto', settings.formattingModel, models(FORMATTING_MODELS), (formattingModel) => set({ formattingModel })) },
    { section: 'ai', title: 'Aprender correções', hint: 'Palavras que você corrige após o ditado entram no dicionário.', control: toggle('autoLearn', 'Aprender correções') },
    {
      section: 'data',
      title: 'Dicionário e snippets',
      hint: 'Importa JSON exportado daqui ou uma lista: “palavra” ou “gatilho;texto” por linha.',
      control: (
        <div className="inline">
          <button type="button" className="btn" onClick={() => void run(async () => { const n = await window.toVoice.importData(); if (n) setDone(`Importados: ${n.dictionary} no dicionário e ${n.snippets} em snippets.`) })}>Importar</button>
          <button type="button" className="btn" onClick={() => void run(async () => { if (await window.toVoice.exportData()) setDone('Arquivo salvo.') })}>Exportar</button>
        </div>
      )
    },
    { section: 'data', title: 'Tutorial', control: <button type="button" className="btn" onClick={onTutorial}>Refazer</button> },
    {
      section: 'data',
      title: 'Configurações',
      hint: 'Atalhos e ajustes voltam ao padrão. Chave, histórico e reuniões ficam.',
      control: (
        <button type="button" className="btn" onClick={async () => { if (await confirmDialog('Voltar todas as configurações ao padrão?')) await window.toVoice.resetSettings() }}>
          Restaurar padrão
        </button>
      )
    },
    {
      section: 'data',
      title: 'Histórico de ditados',
      hint: 'Fica só neste computador. Os Insights continuam.',
      control: (
        <button
          type="button"
          className="btn"
          onClick={async () => {
            if (await confirmDialog('Apagar todo o histórico de ditados?')) await window.toVoice.clearHistory()
          }}
        >
          Apagar tudo
        </button>
      )
    }
  ]

  const q = query.trim().toLowerCase()
  const shown = items.filter((i) => (q ? `${i.title} ${i.hint ?? ''}`.toLowerCase().includes(q) : i.section === section))

  return (
    <div className="settings-grid">
      <aside className="settings-side">
        <SearchField label="Buscar" value={query} onChange={setQuery} />
        {SECTIONS.map(([id, label, Icon]) => (
          <button key={id} type="button" aria-current={!q && section === id ? 'page' : undefined} onClick={() => { setQuery(''); setSection(id); setError(''); setDone('') }}>
            <Icon size={17} strokeWidth={1.8} />
            {label}
          </button>
        ))}
        <footer className="muted small">To Voice {version}</footer>
      </aside>
      <div className="settings-main">
        <IconButton icon={X} label="Fechar" onClick={onClose} />
        <section key={q ? 'search' : section}>
          <h2 className="serif">{q ? 'Resultados' : SECTIONS.find(([id]) => id === section)![1]}</h2>
          {error && <p className="err small" role="alert" style={{ marginBottom: 12 }}>{error}</p>}
          {done && <p className="ok small" role="status" style={{ marginBottom: 12 }}>{done}</p>}
          {!q && section === 'mcp' && <p className="muted lead">Seu app de IA consulta as reuniões gravadas aqui. Os ditados ficam de fora.</p>}
          {shown.length === 0 ? (
            <p className="muted">Nada encontrado.</p>
          ) : (
            <div className="card">
              {shown.map((i) => (
                <div key={i.title} className="setting">
                  <div>
                    <h3>{i.title}</h3>
                    {i.hint && <p className="muted small">{i.hint}</p>}
                  </div>
                  <div className="control">{i.control}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
