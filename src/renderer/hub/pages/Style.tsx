import { useState } from 'react'
import type { Cleanup, Settings, Style, StyleContext } from '../../../shared/types'
import { PageHeader, Tabs } from '../components'

const CONTEXTS: Record<StyleContext, { title: string; apps: string[] }> = {
  personal: { title: 'Vale nas conversas pessoais', apps: ['WhatsApp', 'Telegram', 'Discord', 'Instagram'] },
  work: { title: 'Vale nas conversas de trabalho', apps: ['Slack', 'Teams', 'ClickUp', 'LinkedIn'] },
  email: { title: 'Vale nos e-mails', apps: ['Gmail', 'Outlook', 'Thunderbird'] },
  other: { title: 'Vale em todos os outros apps', apps: ['Documentos', 'Prompts de IA', 'Navegador'] }
}

const CARD: Record<Style, [string, string]> = {
  neutral: ['Natural', 'O seu tom, sem mudar nada'],
  formal: ['Formal.', 'Maiúsculas e pontuação completa'],
  casual: ['Casual', 'Maiúsculas e pouca pontuação'],
  very_casual: ['bem casual', 'Sem maiúsculas, quase sem pontuação'],
  excited: ['Animado!', 'Mais exclamações']
}

const PERSONAL: Partial<Record<Style, string>> = {
  neutral: 'Oi, bora almoçar amanhã? Pode ser meio-dia, se for bom pra você.',
  formal: 'Olá, você está livre para almoçar amanhã? Podemos marcar ao meio-dia, se for conveniente.',
  casual: 'Oi, bora almoçar amanhã? Pode ser meio-dia se for bom pra você',
  very_casual: 'oi bora almoçar amanhã? pode ser meio-dia se for bom pra você'
}
const WORK: Partial<Record<Style, string>> = {
  neutral: 'Oi, se puder, vamos falar dos resultados da semana.',
  formal: 'Olá. Se estiver disponível, gostaria de conversar sobre os resultados da semana.',
  casual: 'Oi, se puder vamos falar dos resultados da semana',
  excited: 'Oi! Se puder, vamos falar dos ótimos resultados da semana!'
}

const LEVELS: [Cleanup, string, string][] = [
  ['none', 'Desligada', 'Cola as palavras exatas, só com snippets e dicionário.'],
  ['light', 'Leve', 'Pontua, tira vícios de fala e aplica suas autocorreções.'],
  ['medium', 'Média', 'Também reescreve trechos confusos ou repetidos.'],
  ['high', 'Alta', 'Também resume, deixando o texto o mais curto possível.']
]

export function StylePage({ settings }: { settings: Settings }): JSX.Element {
  const [tab, setTab] = useState<StyleContext | 'cleanup'>('personal')
  const context = tab === 'cleanup' ? null : CONTEXTS[tab]
  const samples = tab === 'personal' ? PERSONAL : WORK
  const set = (patch: Partial<Settings>): void => void window.toVoice.setSettings(patch)

  return (
    <div className="page narrow">
      <PageHeader title="Estilo" />
      <Tabs
        tabs={[['personal', 'Mensagens pessoais'], ['work', 'Trabalho'], ['email', 'E-mail'], ['other', 'Outros'], ['cleanup', 'Limpeza automática']]}
        value={tab}
        onChange={setTab}
      />
      {tab !== 'cleanup' && context ? (
        <div key={tab}>
          <section className="banner olive">
            <h2>{context.title}</h2>
            <div className="row-line">
              {context.apps.map((app) => (
                <span key={app} className="chip">{app}</span>
              ))}
            </div>
          </section>
          {settings.cleanup === 'none' && (
            <p className="muted" style={{ marginBottom: 14 }}>
              O estilo só funciona com a limpeza automática ligada.{' '}
              <button type="button" className="btn sm" onClick={() => set({ cleanup: 'light' })}>Ligar</button>
            </p>
          )}
          <div className={`style-cards ${settings.cleanup === 'none' ? 'off' : ''}`} role="radiogroup" aria-label="Estilo">
            {(Object.entries(samples) as [Style, string][]).map(([style, text]) => (
              <button
                key={style}
                type="button"
                role="radio"
                aria-checked={settings.styles[tab] === style}
                className="style-card"
                onClick={() => set({ styles: { ...settings.styles, [tab]: style } })}
              >
                <span className="serif">{CARD[style][0]}</span>
                <span className="muted small">{CARD[style][1]}</span>
                <p className="bubble">{text}</p>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="levels" role="radiogroup" aria-label="Limpeza automática">
          {LEVELS.map(([id, title, hint], level) => (
            <button key={id} type="button" role="radio" aria-checked={settings.cleanup === id} className="level" onClick={() => set({ cleanup: id })}>
              <span className="bars" aria-hidden="true">
                {[1, 2, 3].map((n) => <i key={n} className={n <= level ? 'on' : ''} style={{ height: `${30 + n * 22}%` }} />)}
              </span>
              <span>
                <b>{title}</b>
                <span className="muted">{hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
