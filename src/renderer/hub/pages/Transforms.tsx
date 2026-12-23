import { useEffect, useState } from 'react'
import { Plus, RotateCcw, Trash2 } from 'lucide-react'
import type { Settings, Transform } from '../../../shared/types'
import { hotkeyConflict } from '../hotkeyConflict'
import { confirmDialog, FormModal, HotkeyRecorder, Kbd, PageHeader, Toggle } from '../components'

type Draft = Omit<Transform, 'id'> & { id?: string }

export function Transforms({ settings }: { settings: Settings }): JSX.Element {
  const [items, setItems] = useState<Transform[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')

  const reload = (): Promise<void> => window.toVoice.listTransforms().then(setItems)
  useEffect(() => void reload(), [])

  if (!items) return <div className="page" />
  const enabled = settings.transformsEnabled
  const set = (patch: Partial<Settings>): void => void window.toVoice.setSettings(patch)
  const edit = (next: Draft): void => {
    setError('')
    setDraft(next)
  }

  const save = async (): Promise<void> => {
    if (!draft) return
    await window.toVoice.saveTransform({ ...draft, name: draft.name.trim(), prompt: draft.prompt.trim() })
    await reload()
    setDraft(null)
  }

  const setHotkey = (hotkey: number[]): void => {
    const taken = hotkeyConflict(hotkey, settings, items.filter((t) => t.id !== draft?.id))
    setError(taken ? 'Esse atalho já está em uso.' : '')
    if (!taken) setDraft((d) => d && { ...d, hotkey })
  }

  return (
    <div className="page narrow">
      <PageHeader title="Transformações">
        <Toggle label="Ativar transformações" checked={enabled} onChange={(transformsEnabled) => set({ transformsEnabled })} />
      </PageHeader>

      <section className="banner dusk">
        <h2>
          Selecione, aperte o atalho e o texto <em>muda</em>
        </h2>
        <p>Funciona em qualquer app. O resultado entra no lugar do que estava selecionado.</p>
        {!enabled && (
          <div className="row-line">
            <button type="button" className="btn" onClick={() => set({ transformsEnabled: true })}>
              Ativar
            </button>
          </div>
        )}
      </section>

      <div className={enabled ? undefined : 'off'}>
        <section className="card setting">
          <div>
            <h3>Aplicar depois do ditado</h3>
            <p className="muted small">Passa todo ditado por uma transformação antes de colar.</p>
          </div>
          <select className="input" aria-label="Transformação depois do ditado" value={settings.autoTransformId} disabled={!enabled} onChange={(e) => set({ autoTransformId: e.target.value })}>
            <option value="">Nenhuma</option>
            {items.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </section>

        <header className="page-header" style={{ margin: '30px 0 14px' }}>
          <h1 className="serif" style={{ fontSize: 28 }}>Minhas transformações</h1>
          <button
            type="button"
            className="btn ghost sm"
            onClick={async () => {
              if (!(await confirmDialog('Voltar ao padrão? As transformações que você criou serão apagadas.', 'Voltar ao padrão'))) return
              setItems(await window.toVoice.resetTransforms())
            }}
          >
            <RotateCcw size={14} />
            Voltar ao padrão
          </button>
        </header>
        <div className="grid-2">
          {items.map((t) => (
            <button key={t.id} type="button" className="tcard" onClick={() => edit(t)}>
              {t.hotkey.length > 0 ? <Kbd combo={t.hotkey} /> : <span className="kbd-group muted small">Sem atalho</span>}
              <b>{t.name}</b>
              <span className="muted small clamp">{t.prompt}</span>
            </button>
          ))}
          <button type="button" className="tcard new" onClick={() => edit({ name: '', prompt: '', hotkey: [] })}>
            <span className="kbd-group"><Plus size={20} /></span>
            <b>Criar a sua</b>
            <span className="muted small">Escreva a instrução e escolha um atalho.</span>
          </button>
        </div>
      </div>

      <FormModal
        open={draft !== null}
        title={draft?.id ? 'Editar transformação' : 'Nova transformação'}
        submit="Salvar"
        canSubmit={Boolean(draft?.name.trim() && draft.prompt.trim())}
        onClose={() => setDraft(null)}
        onSubmit={save}
      >
        <label>
          Nome
          <input className="input" autoFocus placeholder="Ex.: Traduzir para inglês" value={draft?.name ?? ''} onChange={(e) => setDraft((d) => d && { ...d, name: e.target.value })} />
        </label>
        <label>
          Instrução
          <textarea className="input" rows={6} placeholder="O que a IA deve fazer com o texto?" value={draft?.prompt ?? ''} onChange={(e) => setDraft((d) => d && { ...d, prompt: e.target.value })} />
        </label>
        <div className="card-head">
          <b style={{ fontWeight: 550 }}>Atalho</b>
          <HotkeyRecorder combo={draft?.hotkey ?? []} onChange={setHotkey} onClear={() => setDraft((d) => d && { ...d, hotkey: [] })} />
        </div>
        {error && <p className="err small" role="alert">{error}</p>}
        {draft?.id && (
          <button
            type="button"
            className="btn ghost sm"
            style={{ justifySelf: 'start' }}
            onClick={async () => {
              await window.toVoice.deleteTransform(draft.id!)
              await reload()
              setDraft(null)
            }}
          >
            <Trash2 size={14} />
            Apagar transformação
          </button>
        )}
      </FormModal>
    </div>
  )
}
