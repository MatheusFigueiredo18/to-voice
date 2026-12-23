import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownAZ, ArrowDownWideNarrow, BookA, Pencil, Plus, SearchX, Sparkles, Trash2, Upload } from 'lucide-react'
import type { DictionaryEntry } from '../../../shared/types'
import { Empty, FormModal, IconButton, PageHeader, SearchField, Tabs } from '../components'

const parseVariants = (raw: string): string[] =>
  raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)

function entryVariants(d: DictionaryEntry): string[] {
  const all = [...(d.variants ?? []), ...(d.replaceFrom ? [d.replaceFrom] : [])].map((v) => v.trim()).filter(Boolean)
  return [...new Map(all.map((v) => [v.toLowerCase(), v])).values()]
}

const learned = (d: DictionaryEntry): boolean => d.source === 'auto' || Boolean(d.learning?.length)
const lastChange = (d: DictionaryEntry): number => d.learning?.[0]?.timestamp ?? d.createdAt ?? 0
const learningDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

function LearningEvents({ entry }: { entry: DictionaryEntry }): JSX.Element | null {
  const records = entry.learning ?? []
  if (records.length === 0) return null
  return (
    <details className="muted small">
      <summary>{records.length === 1 ? '1 correção aprendida' : `${records.length} correções aprendidas`}</summary>
      <ol aria-label="Histórico de correções">
        {records.map((r, i) => (
          <li key={i}>
            {learningDate.format(r.timestamp)}: {r.from} → {r.to}
            {r.undone && ' (desfeita)'}
          </li>
        ))}
      </ol>
    </details>
  )
}

export function Dictionary(): JSX.Element {
  const [items, setItems] = useState<DictionaryEntry[] | null>(null)
  const [tab, setTab] = useState<'all' | 'manual' | 'learned'>('all')
  const [byName, setByName] = useState(false)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ id?: string; phrase: string; variants: string } | null>(null)
  const [imported, setImported] = useState('')
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const reload = (): void => void window.toVoice.listDictionary().then(setItems)
    reload()
    return window.toVoice.onDictionaryChanged(reload)
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (items ?? [])
      .filter((d) => tab === 'all' || learned(d) === (tab === 'learned'))
      .filter((d) => !q || [d.phrase, ...entryVariants(d), ...(d.learning ?? []).flatMap((r) => [r.from, r.to])].some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => (byName ? a.phrase.localeCompare(b.phrase, 'pt-BR') : lastChange(b) - lastChange(a)))
  }, [items, tab, query, byName])

  if (!items) return <div className="page" />
  const add = (): void => setEditing({ phrase: '', variants: '' })

  const save = async (): Promise<void> => {
    if (!editing) return
    const entry = { phrase: editing.phrase.trim(), variants: parseVariants(editing.variants) }
    if (editing.id) await window.toVoice.updateDictionary(editing.id, entry)
    else await window.toVoice.addDictionary(entry)
    setEditing(null)
  }

  /** Uma palavra por linha; o que vier depois da vírgula são as grafias erradas. */
  const importFile = async (f: File | undefined): Promise<void> => {
    if (!f) return
    const lines = (await f.text()).split(/\r?\n/).map(parseVariants).filter((l) => l.length > 0)
    for (const [phrase, ...variants] of lines) await window.toVoice.addDictionary({ phrase, variants })
    setImported(`${lines.length} ${lines.length === 1 ? 'palavra importada' : 'palavras importadas'}`)
    setTimeout(() => setImported(''), 3000)
  }

  return (
    <div className="page narrow">
      <PageHeader title="Dicionário">
        {imported && <span className="muted small" role="status">{imported}</span>}
        <input ref={file} type="file" accept=".txt,.csv" hidden onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = '' }} />
        <button type="button" className="btn" title="Arquivo .txt ou .csv: certa, errada, errada" onClick={() => file.current?.click()}>
          <Upload size={15} />
          Importar
        </button>
        <button type="button" className="btn primary" onClick={add}>
          <Plus size={16} />
          Adicionar
        </button>
      </PageHeader>

      <section className="banner olive">
        <h2>
          Escreve do jeito que <em>você</em> escreve
        </h2>
        <p>Nomes, marcas e termos do seu trabalho. O To Voice também aprende quando você corrige um ditado.</p>
        <div className="row-line">
          {['Spoke', 'Kubernetes', 'Goiânia', 'ROAS'].map((w) => (
            <span key={w} className="chip">{w}</span>
          ))}
        </div>
      </section>

      <Tabs tabs={[['all', 'Todas'], ['manual', 'Adicionadas'], ['learned', 'Aprendidas']]} value={tab} onChange={setTab}>
        <SearchField label="Buscar" value={query} onChange={setQuery} />
        <IconButton icon={byName ? ArrowDownAZ : ArrowDownWideNarrow} label={byName ? 'Ordem alfabética' : 'Mais recentes primeiro'} onClick={() => setByName(!byName)} />
      </Tabs>

      {visible.length === 0 ? (
        <Empty icon={query ? SearchX : BookA} title={query ? 'Nada encontrado' : 'Nenhuma palavra aqui'} />
      ) : (
        <ul className="card lined list-card">
          {visible.map((d) => (
            <li key={d.id}>
              <div className="row">
                <div className="main">
                  <b>
                    {d.phrase} {learned(d) && <Sparkles size={13} color="var(--purple)" aria-label="Aprendida" />}
                  </b>
                  {entryVariants(d).length > 0 && <span className="muted small">Corrige: {entryVariants(d).join(', ')}</span>}
                  <LearningEvents entry={d} />
                </div>
                <div className="row-actions">
                  <IconButton icon={Pencil} label={`Editar ${d.phrase}`} onClick={() => setEditing({ id: d.id, phrase: d.phrase, variants: entryVariants(d).join(', ') })} />
                  <IconButton icon={Trash2} label={`Apagar ${d.phrase}`} onClick={() => void window.toVoice.deleteDictionary(d.id)} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <FormModal
        open={editing !== null}
        title={editing?.id ? 'Editar palavra' : 'Nova palavra'}
        submit={editing?.id ? 'Salvar' : 'Adicionar'}
        canSubmit={Boolean(editing?.phrase.trim())}
        onClose={() => setEditing(null)}
        onSubmit={save}
      >
        <label>
          Escrita certa
          <input className="input" autoFocus placeholder="Ex.: Spoke" value={editing?.phrase ?? ''} onChange={(e) => setEditing((x) => x && { ...x, phrase: e.target.value })} />
        </label>
        <label>
          Quando vier errado como
          <input className="input" placeholder="Opcional. Ex.: Spock, espoque" value={editing?.variants ?? ''} onChange={(e) => setEditing((x) => x && { ...x, variants: e.target.value })} />
        </label>
      </FormModal>
    </div>
  )
}
