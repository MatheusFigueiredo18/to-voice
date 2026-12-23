import { useEffect, useState } from 'react'
import { Pencil, Plus, Scissors, SearchX, Trash2 } from 'lucide-react'
import type { Snippet } from '../../../shared/types'
import { Empty, FormModal, IconButton, PageHeader, SearchField } from '../components'

const EXAMPLES: [string, string][] = [
  ['meu e-mail', 'nome@empresa.com.br'],
  ['link da agenda', 'cal.com/voce/30min'],
  ['assinatura', 'Abraço, equipe de atendimento']
]

export function Snippets(): JSX.Element {
  const [items, setItems] = useState<Snippet[] | null>(null)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ id?: string; trigger: string; text: string } | null>(null)

  const reload = (): Promise<void> => window.toVoice.listSnippets().then(setItems)
  useEffect(() => void reload(), [])

  if (!items) return <div className="page" />
  const q = query.trim().toLowerCase()
  const visible = items.filter((s) => !q || `${s.trigger}\n${s.text}`.toLowerCase().includes(q))

  const save = async (): Promise<void> => {
    if (!editing) return
    await window.toVoice.saveSnippet({ ...editing, trigger: editing.trigger.trim() })
    await reload()
    setEditing(null)
  }

  return (
    <div className="page narrow">
      <PageHeader title="Snippets">
        {items.length > 0 && <SearchField label="Buscar" value={query} onChange={setQuery} />}
        <button type="button" className="btn primary" onClick={() => setEditing({ trigger: '', text: '' })}>
          <Plus size={16} />
          Adicionar
        </button>
      </PageHeader>

      <section className="banner warm">
        <h2>
          O que <em>você</em> não devia digitar de novo
        </h2>
        <p>Diga a frase curta no meio do ditado e o texto inteiro entra no lugar.</p>
        <div className="row-line">
          {EXAMPLES.map(([trigger, text]) => (
            <span key={trigger} className="chip">
              <s style={{ textDecoration: 'none' }}>“{trigger}”</s>
              {text}
            </span>
          ))}
        </div>
      </section>

      {visible.length === 0 ? (
        <Empty icon={q ? SearchX : Scissors} title={q ? 'Nada encontrado' : 'Nenhum snippet ainda'} />
      ) : (
        <ul className="card lined list-card">
          {visible.map((s) => (
            <li key={s.id}>
              <div className="row">
                <div className="main">
                  <b>“{s.trigger}”</b>
                  <span className="muted ellipsis">{s.text}</span>
                </div>
                <div className="row-actions">
                  <IconButton icon={Pencil} label={`Editar ${s.trigger}`} onClick={() => setEditing(s)} />
                  <IconButton icon={Trash2} label={`Apagar ${s.trigger}`} onClick={() => void window.toVoice.deleteSnippet(s.id).then(reload)} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <FormModal
        open={editing !== null}
        title={editing?.id ? 'Editar snippet' : 'Novo snippet'}
        submit={editing?.id ? 'Salvar' : 'Adicionar'}
        canSubmit={Boolean(editing?.trigger.trim() && editing.text.trim())}
        onClose={() => setEditing(null)}
        onSubmit={save}
      >
        <label>
          Quando eu disser
          <input className="input" autoFocus placeholder="Ex.: meu e-mail" value={editing?.trigger ?? ''} onChange={(e) => setEditing((x) => x && { ...x, trigger: e.target.value })} />
        </label>
        <label>
          Escreva
          <textarea className="input" rows={5} value={editing?.text ?? ''} onChange={(e) => setEditing((x) => x && { ...x, text: e.target.value })} />
        </label>
      </FormModal>
    </div>
  )
}
