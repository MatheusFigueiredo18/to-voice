import { useEffect, useState } from 'react'
import type { HistoryItem, Settings } from '../../../shared/types'
import { HotkeyRecorder, Kbd, Logo } from '../components'
import { ApiKeyField, LANGUAGES } from './Settings'

export function Welcome({ settings, onDone }: { settings: Settings; onDone: () => void }): JSX.Element {
  const [step, setStep] = useState(0)
  const [hasKey, setHasKey] = useState(false)
  const [first, setFirst] = useState<HistoryItem | null>(null)

  useEffect(() => {
    void window.toVoice.hasApiKey().then(setHasKey)
    return window.toVoice.onHistoryAdded((item) => {
      if (item.status === 'ok') setFirst(item)
    })
  }, [])

  const finish = async (): Promise<void> => {
    await window.toVoice.setSettings({ onboardingDone: true })
    onDone()
  }

  return (
    <div className="welcome">
      <div className="welcome-form">
      <Logo />
      <div className="steps">
        {[0, 1, 2].map((i) => (
          <span key={i} className={i <= step ? 'on' : ''} />
        ))}
      </div>

      {step === 0 && (
        <div className="welcome-card">
          <h1>Fale. O texto aparece.</h1>
          <p className="muted">
            O To Voice transforma sua voz em texto limpo e formatado em qualquer app: e-mail, chat, documentos e código.
            Para isso ele usa a Groq. Cole sua chave de API abaixo.
          </p>
          <ApiKeyField onSaved={() => void window.toVoice.hasApiKey().then(setHasKey)} />
          <button className="btn primary big" disabled={!hasKey} onClick={() => setStep(1)}>
            Continuar
          </button>
        </div>
      )}

      {step === 1 && (
        <div className="welcome-card">
          <h1>Seu atalho e idioma</h1>
          <p className="muted">
            Segure o atalho enquanto fala e solte para inserir o texto. Toque duas vezes para o modo mãos livres.
          </p>
          <HotkeyRecorder combo={settings.hotkey} onChange={(hotkey) => void window.toVoice.setSettings({ hotkey })} />
          <select
            className="input"
            value={settings.language}
            onChange={(e) => void window.toVoice.setSettings({ language: e.target.value })}
          >
            {LANGUAGES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
          <button className="btn primary big" onClick={() => setStep(2)}>
            Continuar
          </button>
        </div>
      )}

      {step === 2 && (
        <div className="welcome-card">
          <h1>Experimente</h1>
          <p className="muted">
            Clique na caixa, segure <Kbd combo={settings.hotkey} /> e diga algo como “Oi, tudo bem? Vamos marcar
            amanhã às três.”
          </p>
          <textarea className="input" autoFocus placeholder="Seu texto vai aparecer aqui…" />
          {first && <p className="ok small">Funcionou! {first.words} palavras em {(first.latencyMs / 1000).toFixed(1)} s.</p>}
          <button className="btn primary big" onClick={() => void finish()}>
            {first ? 'Começar a usar' : 'Pular'}
          </button>
        </div>
      )}
      </div>
      <div className="banner">
        <h2>Pense em voz alta. O texto se resolve <em>sozinho</em>.</h2>
      </div>
    </div>
  )
}
