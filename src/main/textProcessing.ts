import type { DictionaryEntry, Snippet } from '../shared/types'

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Fronteira de palavra que entende acentos (o \b do JS só conhece ASCII).
function wordPattern(term: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(term.trim())}(?![\\p{L}\\p{N}])`, 'giu')
}

/** Expande snippets: se o trigger é dito, ele vira o texto do snippet. */
export function applySnippets(text: string, snippets: Snippet[]): string {
  let out = text
  for (const s of snippets) {
    if (!s.trigger.trim()) continue
    // remove pontuação que o Whisper costuma colar logo depois do trigger
    const re = new RegExp(wordPattern(s.trigger).source + '[.!?,]?', 'giu')
    out = out.replace(re, () => s.text)
  }
  return out
}

const VOWEL_GROUP: Record<string, string> = { a: 'a', e: 'e', i: 'e', o: 'o', u: 'o' }

/**
 * Chave de pronúncia aproximada: o Whisper escreve "Spock", "SPOK" ou "espoque"
 * para "Spoke". A primeira vogal entra na chave para "speak" e "spike" não colidirem.
 */
export function soundKey(word: string): string {
  const w = word
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/^[ei](?=s[^aeiou])/, '') // "espoque": o português acrescenta um "e" antes de "sp"
    .replace(/ph/g, 'f')
    .replace(/ch/g, 'x')
    .replace(/ck|qu|q|c(?=[aou])|c$/g, 'k')
    .replace(/c/g, 's')
    .replace(/h/g, '')
    .replace(/y/g, 'i')
    .replace(/w/g, 'u')
    .replace(/z/g, 's')
  const first = w.search(/[aeiou]/)
  if (first === -1) return w
  const consonants = w.slice(first).replace(/[aeiou]+/g, '')
  return (w.slice(0, first) + VOWEL_GROUP[w[first]] + consonants).replace(/(.)\1+/g, '$1')
}

/** Variantes de um termo, incluindo o `replaceFrom` antigo, sem repetição nem vazias. */
export function entryVariants(d: Pick<DictionaryEntry, 'variants' | 'replaceFrom'>): string[] {
  const all = [...(d.variants ?? []), ...(d.replaceFrom ? [d.replaceFrom] : [])].map((v) => v.trim()).filter(Boolean)
  return [...new Map(all.map((v) => [v.toLowerCase(), v])).values()]
}

/** Aplica as variantes do dicionário (variante → phrase) e corrige palavras que soam como um termo. */
export function applyReplacements(text: string, dictionary: DictionaryEntry[]): string {
  let out = text
  // variantes mais longas primeiro: "Spock Team" antes de "Spock"
  const pairs = dictionary
    .flatMap((d) => entryVariants(d).map((v) => ({ from: v, to: d.phrase.trim() })))
    .filter((p) => p.to && p.from.toLowerCase() !== p.to.toLowerCase())
    .sort((a, b) => b.from.length - a.from.length)
  for (const p of pairs) {
    out = out.replace(wordPattern(p.from), () => p.to)
  }
  // shortcut: só termos de uma palavra; nomes compostos dependem da IA, até haver casos reais
  const bySound = new Map<string, string>()
  const exact = new Map<string, string>()
  for (const d of dictionary) {
    const phrase = d.phrase.trim()
    if (!phrase) continue
    exact.set(phrase.toLowerCase(), phrase)
    const key = soundKey(phrase)
    if (/^[\p{L}\p{N}]{3,}$/u.test(phrase) && key.length >= 4 && !bySound.has(key)) bySound.set(key, phrase)
  }
  if (exact.size === 0) return out
  return out.replace(/[\p{L}\p{N}]{3,}/gu, (word) => exact.get(word.toLowerCase()) ?? bySound.get(soundKey(word)) ?? word)
}

/** Prompt para o Whisper: vocabulário ajuda no reconhecimento de nomes próprios. */
export function whisperPrompt(dictionary: DictionaryEntry[]): string {
  const words = dictionary.map((d) => d.phrase.trim()).filter(Boolean)
  // Whisper só considera ~224 tokens de prompt; corta por segurança.
  let prompt = ''
  for (const w of words) {
    if ((prompt + w).length > 600) break
    prompt += (prompt ? ', ' : '') + w
  }
  return prompt ? `${prompt}.` : ''
}

/**
 * Remove vazamentos do `prompt` do Whisper no fim do texto (ex.: "To V" ou "To V To V"
 * vindos de "To Voice" no dicionário durante silêncio ao soltar o atalho).
 */
export function stripPromptLeak(text: string, dictionary: DictionaryEntry[]): string {
  const multi = dictionary
    .map((d) => d.phrase.trim().replace(/\s+/g, ' ').toLowerCase())
    .filter((p) => /\s/.test(p))
  const fullPrompt = whisperPrompt(dictionary).replace(/\.$/, '').toLowerCase()
  if (multi.length === 0 && !fullPrompt) return text

  let out = text.trim()
  while (out) {
    if (fullPrompt && dictionary.length >= 2) {
      const tail = out.replace(/[.,!?]+$/, '')
      if (tail.toLowerCase().endsWith(fullPrompt)) {
        const before = tail.slice(0, tail.length - fullPrompt.length)
        if (!before || /[\s,.;:!?]$/.test(before)) {
          out = before.replace(/[,\s]+$/, '').trimEnd()
          continue
        }
      }
    }

    const strippedEnd = out.replace(/[.,!?]+$/, '')
    const matches = [...strippedEnd.matchAll(/\S+/gu)]
    let cutIndex = -1
    for (let k = Math.min(4, matches.length); k >= 2; k--) {
      const idx = matches[matches.length - k].index!
      const cand = strippedEnd.slice(idx).replace(/\s+/g, ' ').toLowerCase()
      if (multi.some((p) => p.length > cand.length && p.startsWith(cand) && p[cand.length] !== ' ')) {
        cutIndex = idx
        break
      }
    }
    if (cutIndex === -1) break
    const before = strippedEnd.slice(0, cutIndex)
    if (cutIndex > 0 && !/[\s,.;:!?]$/.test(before)) break
    out = before.replace(/[,\s]+$/, '').trimEnd()
  }
  return out
}

// Alucinações típicas do Whisper em áudio quase silencioso.
const HALLUCINATIONS = [
  /^obrigad[oa]\.?$/i,
  /^legendas? (pela|por) .*$/i,
  /amara\.org/i,
  /^thank(s| you)( for watching)?[.!]?$/i,
  /^tchau\.?$/i,
  /^\.+$/,
  /^you$/i
]

export function isLikelyHallucination(text: string, peak: number): boolean {
  const t = text.trim()
  if (!t) return true
  return peak < 0.06 && HALLUCINATIONS.some((re) => re.test(t))
}

export function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/u).length : 0
}

const ENTER_COMMAND = /(?:^|[\s,.;:]+)(?:e\s+)?(?:apert[ea]r?|pression[ea]r?|tecl[ea]|press)\s+(?:o\s+|a\s+tecla\s+)?enter[\s.!]*$/iu

/** "aperte enter" no fim do ditado: sai do texto e vira a tecla. */
export function takeEnterCommand(text: string): { text: string; enter: boolean } {
  const enter = ENTER_COMMAND.test(text)
  return { text: enter ? text.replace(ENTER_COMMAND, '') : text, enter }
}
