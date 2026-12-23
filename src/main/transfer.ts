import type { DictionaryEntry, Snippet } from '../shared/types'

export interface Transfer {
  dictionary: Pick<DictionaryEntry, 'phrase' | 'variants'>[]
  snippets: Pick<Snippet, 'trigger' | 'text'>[]
}

export function exportData(dictionary: DictionaryEntry[], snippets: Snippet[]): string {
  const data: Transfer = {
    dictionary: dictionary.map(({ phrase, variants }) => ({ phrase, variants })),
    snippets: snippets.map(({ trigger, text }) => ({ trigger, text }))
  }
  return JSON.stringify(data, null, 2)
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

/** JSON exportado daqui, ou lista simples: "palavra" por linha, "gatilho;texto" para snippet. */
export function parseImport(content: string): Transfer {
  const text = content.replace(/^\uFEFF/, '').trim()
  if (text.startsWith('{')) {
    const raw = JSON.parse(text) as { dictionary?: unknown; snippets?: unknown }
    const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'object' && x !== null) : [])
    return {
      dictionary: list(raw.dictionary).flatMap((d) =>
        isText(d.phrase) ? [{ phrase: d.phrase.trim(), variants: Array.isArray(d.variants) ? d.variants.filter(isText) : [] }] : []
      ),
      snippets: list(raw.snippets).flatMap((s) => (isText(s.trigger) && isText(s.text) ? [{ trigger: s.trigger.trim(), text: s.text }] : []))
    }
  }
  const out: Transfer = { dictionary: [], snippets: [] }
  for (const line of text.split(/\r?\n/)) {
    const [, first, second] = /^\s*"?(.+?)"?\s*(?:[;\t]\s*"?(.+?)"?\s*)?$/.exec(line) ?? []
    if (!first) continue
    if (second) out.snippets.push({ trigger: first, text: second })
    else out.dictionary.push({ phrase: first, variants: [] })
  }
  return out
}
