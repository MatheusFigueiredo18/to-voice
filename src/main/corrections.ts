import type { DictionaryEntry, LearnedCorrection } from '../shared/types'
import { entryVariants, soundKey } from './textProcessing.ts'

/**
 * Aprendizado de correções: depois do ditado, o To Voice lê o campo de texto e
 * compara o que colou com o que a pessoa deixou ali. Troca curta de palavras
 * parecidas ("Spock" → "Spoke") vira variante no dicionário; reescrita de frase, não.
 * Sem electron aqui, para os autotestes rodarem no Node.
 */

/** Campos diferentes devolvem \r\n, NBSP e espaço estreito; compara-se sempre a forma simples. */
export function normalizeField(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[\u00a0\u202f\u2007]/g, ' ')
}

export interface FieldAnchor {
  before: string // texto do campo antes do trecho colado
  after: string // texto do campo depois do trecho colado
}

/** Acha o trecho colado no campo. Sem ele (campo ilegível ou outro foco), não há o que observar. */
export function anchorPaste(field: string, pasted: string): FieldAnchor | null {
  const text = normalizeField(field)
  const needle = normalizeField(pasted).trim()
  if (!needle) return null
  const at = text.lastIndexOf(needle)
  if (at === -1) return null
  return { before: text.slice(0, at), after: text.slice(at + needle.length) }
}

/**
 * O trecho ditado como está agora, ou null se o campo mudou fora dele
 * (mensagem enviada, outro campo em foco). Texto digitado depois do ditado entra
 * no trecho e aparece como inserção no fim, que não conta como correção.
 */
export function editedRegion(field: string, anchor: FieldAnchor): string | null {
  const text = normalizeField(field)
  if (!text.trim()) return null
  if (!text.startsWith(anchor.before)) return null
  const rest = text.slice(anchor.before.length)
  const after = anchor.after.trim() ? anchor.after.trimEnd() : ''
  if (!after) return rest.trimEnd()
  const end = rest.lastIndexOf(after)
  if (end === -1 || rest.slice(end + after.length).trim()) return null
  return rest.slice(0, end)
}

interface Token {
  raw: string // palavra sem a pontuação das pontas
  key: string // para comparar: minúscula
}

const EDGE_PUNCT = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu

function tokenize(text: string): Token[] {
  return text
    .split(/\s+/u)
    .map((w) => w.replace(EDGE_PUNCT, ''))
    .filter(Boolean)
    .map((raw) => ({ raw, key: raw.toLowerCase() }))
}

interface Hunk {
  removed: Token[]
  added: Token[]
  /** Hunk encostado no fim do texto editado: pode ser palavra ainda sendo digitada. */
  atEnd: boolean
}

/** Diferença palavra a palavra (LCS). Os textos são curtos: um ditado. */
function diffWords(a: Token[], b: Token[]): Hunk[] {
  const n = a.length
  const m = b.length
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i].raw === b[j].raw ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }
  const hunks: Hunk[] = []
  let cur: Hunk | null = null
  let i = 0
  let j = 0
  const flush = (): void => {
    if (cur && (cur.removed.length || cur.added.length)) hunks.push({ ...cur, atEnd: j >= m })
    cur = null
  }
  while (i < n || j < m) {
    if (i < n && j < m && a[i].raw === b[j].raw) {
      flush()
      i++
      j++
    } else if (j < m && (i >= n || lcs[i][j + 1] >= lcs[i + 1][j])) {
      cur ??= { removed: [], added: [], atEnd: false }
      cur.added.push(b[j++])
    } else {
      cur ??= { removed: [], added: [], atEnd: false }
      cur.removed.push(a[i++])
    }
  }
  flush()
  return hunks
}

function plain(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, k) => k)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let k = 1; k <= b.length; k++) {
      const tmp = row[k]
      row[k] = Math.min(row[k] + 1, row[k - 1] + 1, prev + (a[i - 1] === b[k - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return row[b.length]
}

/** Parecido o bastante para ser a mesma fala mal reconhecida, e não outra palavra escolhida. */
export function soundsAlike(from: string, to: string): boolean {
  const a = plain(from)
  const b = plain(to)
  if (!a || !b) return false
  if (soundKey(a) === soundKey(b) && soundKey(a).length >= 2) return true
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length) >= 0.5
}

// Palavras tão comuns que trocar todas as ocorrências estragaria outros ditados.
const COMMON = new Set(
  (
    'a o e é as os um uma uns umas de do da dos das em no na nos nas ao aos à às por pelo pela pelos pelas para pra pro ' +
    'com sem que se não nao sim mais mas ou já ja só so eu tu ele ela nós nos vós eles elas você voce vocês voces me te ' +
    'lhe meu minha seu sua isso isto esse essa este esta aquele aquela tem ter foi ser está esta estou era vai vou como ' +
    'quando onde quem qual muito pouco também tambem aí ai lá la aqui então entao bem bom boa the of and to in is it a an'
  ).split(/\s+/)
)

const MAX_WORDS = 3

/**
 * Correções em `edited` em relação a `pasted`: trocas de 1 a 3 palavras por 1 a 3
 * palavras que soam parecido. Mudança só de maiúscula (exceto sigla em caixa alta),
 * palavra comum ou reescrita ficam de fora.
 */
export function findCorrections(pasted: string, edited: string): LearnedCorrection[] {
  const a = tokenize(normalizeField(pasted))
  const b = tokenize(normalizeField(edited))
  if (a.length === 0 || b.length === 0) return []
  const hunks = diffWords(a, b)
  // o campo foi trocado inteiro (mensagem enviada e outra escrita): nada a aprender,
  // exceto quando o ditado inteiro tinha até 3 palavras e a pessoa corrigiu o termo
  const kept = a.length - hunks.reduce((s, h) => s + h.removed.length, 0)
  const shortReplacement =
    a.length <= MAX_WORDS && hunks.length === 1 && hunks[0].removed.length > 0 && hunks[0].added.length > 0
  if (!shortReplacement && kept < Math.ceil(a.length / 2)) return []

  const out: LearnedCorrection[] = []
  for (const h of hunks) {
    if (h.removed.length === 0 || h.added.length === 0) continue
    if (h.removed.length > MAX_WORDS || h.added.length > MAX_WORDS) continue
    const from = h.removed.map((t) => t.raw).join(' ')
    const to = h.added.map((t) => t.raw).join(' ')
    const toAllCaps = to.length >= 2 && to === to.toUpperCase() && to !== to.toLowerCase() && from !== from.toUpperCase()
    if (from.toLowerCase() === to.toLowerCase() && !toAllCaps) continue // só maiúscula: começo de frase, não grafia
    if (plain(from).length < 3) continue
    if (h.removed.every((t) => COMMON.has(t.key))) continue
    if (h.atEnd && plain(to).length < plain(from).length && plain(from).startsWith(plain(to))) continue // ainda digitando
    if (!soundsAlike(from, to)) continue
    out.push({ from, to })
  }
  return out
}

export type LearnOutcome =
  | { kind: 'added'; entry: DictionaryEntry }
  | { kind: 'variant'; entry: DictionaryEntry }
  | { kind: 'unlearned'; entry: DictionaryEntry } // a pessoa desfez uma troca do dicionário
  | { kind: 'none'; entry: DictionaryEntry }

/**
 * Leva a correção para o dicionário, mudando `dictionary` no lugar.
 * `newEntry` cria a entrada (id e data vêm de fora para o teste ser determinístico).
 */
export function learnCorrection(
  dictionary: DictionaryEntry[],
  c: LearnedCorrection,
  newEntry: (e: Omit<DictionaryEntry, 'id'>) => DictionaryEntry
): LearnOutcome {
  const lower = (s: string): string => s.trim().toLowerCase()
  // o dicionário trocou "spot" por "Spoke" e a pessoa voltou para "spot": esquece a variante
  const undone = dictionary.find(
    (d) => lower(d.phrase) === lower(c.from) && entryVariants(d).some((v) => lower(v) === lower(c.to))
  )
  if (undone) {
    undone.variants = entryVariants(undone).filter((v) => lower(v) !== lower(c.to))
    delete undone.replaceFrom
    return { kind: 'unlearned', entry: undone }
  }

  const existing = dictionary.find((d) => d.phrase.trim() === c.to.trim())
  if (existing && entryVariants(existing).some((v) => lower(v) === lower(c.from))) {
    return { kind: 'none', entry: existing }
  }
  // a mesma variante não pode apontar para dois termos: a correção nova vence
  for (const d of dictionary) {
    if (entryVariants(d).some((v) => lower(v) === lower(c.from))) {
      d.variants = entryVariants(d).filter((v) => lower(v) !== lower(c.from))
      delete d.replaceFrom
    }
  }
  if (existing) {
    existing.variants = [...entryVariants(existing), c.from]
    delete existing.replaceFrom
    return { kind: 'variant', entry: existing }
  }

  const entry = newEntry({ phrase: c.to, variants: [c.from], source: 'auto' })
  dictionary.unshift(entry)
  return { kind: 'added', entry }
}
