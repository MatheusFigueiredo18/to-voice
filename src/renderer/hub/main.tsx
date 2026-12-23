import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BookA,
  ChartColumn,
  CircleDot,
  LayoutGrid,
  Moon,
  PanelLeft,
  Scissors,
  Settings as Gear,
  StickyNote,
  Sun,
  Type,
  WandSparkles,
  type LucideIcon
} from 'lucide-react'
import type { Settings, Theme } from '../../shared/types'
import { Home } from './pages/Home'
import { Meetings } from './pages/Meetings'
import { Insights } from './pages/Insights'
import { Notes, QuickNote } from './pages/Notes'
import { Dictionary } from './pages/Dictionary'
import { Snippets } from './pages/Snippets'
import { StylePage } from './pages/Style'
import { Transforms } from './pages/Transforms'
import { SettingsModal } from './pages/Settings'
import { Welcome } from './pages/Welcome'
import { ConfirmHost, IconButton, Logo } from './components'
import './hub.css'

const NAV: { id: Page; label: string; icon: LucideIcon }[] = [
  { id: 'home', label: 'Início', icon: LayoutGrid },
  { id: 'meetings', label: 'Notetaker', icon: CircleDot },
  { id: 'insights', label: 'Insights', icon: ChartColumn },
  { id: 'dictionary', label: 'Dicionário', icon: BookA },
  { id: 'snippets', label: 'Snippets', icon: Scissors },
  { id: 'style', label: 'Estilo', icon: Type },
  { id: 'transforms', label: 'Transformações', icon: WandSparkles },
  { id: 'notes', label: 'Bloco de notas', icon: StickyNote }
]
export type Page = 'home' | 'meetings' | 'insights' | 'dictionary' | 'snippets' | 'style' | 'transforms' | 'notes'
type Route = Page | 'welcome' | 'settings'

const initial = location.hash.replace('#', '') as Route
const isPage = (r: string): r is Page => NAV.some((n) => n.id === r)

/** Troca de tema com esmaecimento: espera o Windows aplicar as cores antes de revelar. */
function setTheme(theme: Theme): void {
  document.startViewTransition(async () => {
    await window.toVoice.setSettings({ theme })
    await new Promise((r) => setTimeout(r, 60))
  })
}

/** Vale para o hub e para a janela de notas. */
function applyZoom({ zoom }: Settings): void {
  document.documentElement.style.setProperty('--zoom', String(zoom))
}
void window.toVoice.getSettings().then(applyZoom)
window.toVoice.onSettings(applyZoom)

function App(): JSX.Element | null {
  const [page, setPage] = useState<Page>(isPage(initial) ? initial : initial.startsWith('meeting/') ? 'meetings' : 'home')
  const [visit, setVisit] = useState(0)
  const [welcome, setWelcome] = useState(initial === 'welcome')
  const [settingsOpen, setSettingsOpen] = useState(initial === 'settings')
  const [settings, setSettings] = useState<Settings | null>(null)
  const [recording, setRecording] = useState(false)
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [slim, setSlim] = useState(() => localStorage.getItem('slim') === '1')

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const onMedia = (): void => setDark(media.matches)
    const phase = (): void => void window.toVoice.meetingPhase().then((p) => setRecording(p === 'recording'))
    void window.toVoice.getSettings().then(setSettings)
    phase()
    media.addEventListener('change', onMedia)
    const offs = [
      window.toVoice.onSettings(setSettings),
      window.toVoice.onMeetingsChanged(phase),
      window.toVoice.onNavigate((r) => {
        if (r === 'settings') setSettingsOpen(true)
        else if (r.startsWith('meeting/')) {
          location.hash = r // a página lê o id ao montar
          setVisit((v) => v + 1)
          setPage('meetings')
        } else if (isPage(r)) setPage(r)
      })
    ]
    return () => {
      media.removeEventListener('change', onMedia)
      offs.forEach((off) => off())
    }
  }, [])

  if (!settings) return null
  if (welcome) return <Welcome settings={settings} onDone={() => setWelcome(false)} />

  const toggleSlim = (): void => {
    localStorage.setItem('slim', slim ? '0' : '1')
    setSlim(!slim)
  }

  return (
    <div className={`shell ${slim ? 'slim' : ''}`}>
      <header className="titlebar">
        <IconButton icon={PanelLeft} label={slim ? 'Abrir menu' : 'Recolher menu'} onClick={toggleSlim} />
        <span className="push" />
        <IconButton icon={dark ? Sun : Moon} label={dark ? 'Tema claro' : 'Tema escuro'} onClick={() => setTheme(dark ? 'light' : 'dark')} />
      </header>
      <aside className="sidebar">
        <Logo />
        <nav>
          <i className="nav-mark" />
          {NAV.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" title={slim ? label : undefined} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>
              <Icon size={18} strokeWidth={1.8} />
              <span>{label}</span>
              {id === 'meetings' && recording && <i className="rec-dot" aria-label="Gravando" />}
            </button>
          ))}
        </nav>
        <nav className="bottom">
          <button type="button" title={slim ? 'Configurações' : undefined} onClick={() => setSettingsOpen(true)}>
            <Gear size={18} strokeWidth={1.8} />
            <span>Configurações</span>
          </button>
        </nav>
      </aside>
      <main className="content">
        {page === 'home' && <Home settings={settings} go={setPage} />}
        {page === 'meetings' && <Meetings key={visit} />}
        {page === 'insights' && <Insights />}
        {page === 'dictionary' && <Dictionary />}
        {page === 'snippets' && <Snippets />}
        {page === 'style' && <StylePage settings={settings} />}
        {page === 'transforms' && <Transforms settings={settings} />}
        {page === 'notes' && <Notes settings={settings} />}
      </main>
      <SettingsModal open={settingsOpen} settings={settings} onClose={() => setSettingsOpen(false)} onTheme={setTheme} onTutorial={() => { setSettingsOpen(false); setWelcome(true) }} />
      <ConfirmHost />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  initial.startsWith('quick') ? (
    <>
      <QuickNote />
      <ConfirmHost />
    </>
  ) : (
    <App />
  )
)
