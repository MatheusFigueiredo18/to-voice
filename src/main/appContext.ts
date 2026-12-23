import type { AppCategory, StyleContext } from '../shared/types'

const BROWSERS = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'opera_gx', 'vivaldi', 'arc', 'zen'])

const BY_PROCESS: [RegExp, AppCategory][] = [
  [/^(claude|chatgpt|cursor|perplexity|copilot|windsurf|orca)$/, 'ai'],
  [/^(whatsapp|telegram|discord|signal|messenger|instagram)/, 'personal'],
  [/^(slack|ms-teams|teams|clickup|googlechat)$/, 'work'],
  [/^(outlook|olk|thunderbird|mailspring|hxoutlook|em client)$/, 'email'],
  [/^(winword|notepad|notepad\+\+|obsidian|notion|onenote|soffice|excel|powerpnt|wordpad)$/, 'docs']
]

// no navegador o processo é sempre o mesmo; o título da aba diz o site
const BY_TITLE: [RegExp, AppCategory][] = [
  [/\b(gmail|outlook|hotmail|webmail|proton mail|e-mail)\b/i, 'email'],
  [/\b(slack|microsoft teams|clickup|google chat|linkedin)\b/i, 'work'],
  [/\b(whatsapp|telegram|discord|messenger|instagram)\b/i, 'personal'],
  [/\b(chatgpt|claude|gemini|perplexity|copilot|deepseek|grok|lovable)\b/i, 'ai'],
  [/\b(documentos google|google docs|planilhas google|google sheets|notion|word)\b/i, 'docs']
]

export function appCategory(process: string, title: string): AppCategory {
  const name = process.toLowerCase()
  if (BROWSERS.has(name)) return BY_TITLE.find(([re]) => re.test(title))?.[1] ?? 'other'
  return BY_PROCESS.find(([re]) => re.test(name))?.[1] ?? 'other'
}

export function styleContext(category: AppCategory): StyleContext {
  return category === 'personal' || category === 'work' || category === 'email' ? category : 'other'
}
