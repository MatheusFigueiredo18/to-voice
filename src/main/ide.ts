import { readdir, readFile, stat } from 'fs/promises'
import { basename, join } from 'path'
import { fileURLToPath } from 'url'

/** Processo do editor (minúsculo) → pasta de dados em %APPDATA%. */
const EDITORS: Record<string, string> = {
  code: 'Code',
  'code - insiders': 'Code - Insiders',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  devin: 'Devin',
  vscodium: 'VSCodium',
  antigravity: 'Antigravity'
}
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', 'build', 'coverage', 'vendor', 'target', 'venv', '__pycache__'])
const MAX_FILES = 5000
const MAX_SOURCE_BYTES = 300_000
const CACHE_MS = 60_000

const fold = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** "MeetingStore_v2" → meeting, store, v, 2 */
const parts = (name: string): string[] => name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? []

/** Nome de arquivo falado ("index ponto ts", "meeting store ponto tsx") vira @arquivo. */
export function tagFiles(text: string, files: string[]): string {
  let out = text
  const lower = fold(text).replace(/\s/g, '')
  const names = [...new Set(files.map((f) => basename(f)))].sort((a, b) => b.length - a.length)
  for (const name of names) {
    const dot = name.lastIndexOf('.')
    if (dot < 1) continue
    const ext = name.slice(dot + 1)
    const words = parts(name.slice(0, dot))
    if (words.length === 0 || !lower.includes(ext.toLowerCase()) || !lower.includes(words[0].toLowerCase())) continue
    const spoken = `${words.map(escapeRegex).join('[\\s._-]*')}\\s*(?:\\.|ponto|dot)\\s*${[...ext].map(escapeRegex).join('\\s?')}`
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}@/._-])${spoken}(?![\\p{L}\\p{N}])`, 'giu'), () => `@${name}`)
  }
  return out
}

/** Nomes do código (com duas ou mais palavras) que a pessoa parece ter falado. */
export function spokenIdentifiers(text: string, source: string): string[] {
  const words = ` ${(fold(text).match(/[a-z0-9]+/g) ?? []).join(' ')} `
  const joined = new Set(words.trim().split(' '))
  const found = [...new Set(source.match(/[A-Za-z_$][\w$]*/g) ?? [])].filter((id) => {
    const p = parts(id).map((w) => w.toLowerCase())
    return p.length >= 2 && (words.includes(` ${p.join(' ')} `) || joined.has(p.join('')))
  })
  return found.slice(0, 30)
}

/** Pasta aberta e arquivo ativo, pelo título da janela: "arquivo - pasta - Editor". */
export function matchWorkspace(title: string, folders: string[]): { folder: string; file: string } | null {
  const clean = title.replace(/^[●•*]\s*/, '')
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
    const name = basename(folder)
    if (clean.startsWith(`${name} - `)) return { folder, file: '' }
    const at = clean.indexOf(` - ${name} - `)
    if (at > 0) return { folder, file: clean.slice(0, at) }
  }
  return null
}

export function storedFolders(storageJson: string): string[] {
  const uris = new Set([...storageJson.matchAll(/"(file:\/\/\/[^"]+)"/g)].map((m) => m[1]))
  return [...uris].flatMap((uri) => {
    try {
      return [fileURLToPath(uri)]
    } catch {
      return []
    }
  })
}

const cache = new Map<string, { at: number; files: string[] }>()

async function listFiles(folder: string): Promise<string[]> {
  const hit = cache.get(folder)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.files
  const files: string[] = []
  const queue = [folder]
  while (queue.length > 0 && files.length < MAX_FILES) {
    const dir = queue.shift()!
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) queue.push(join(dir, entry.name))
      } else files.push(join(dir, entry.name))
    }
  }
  cache.set(folder, { at: Date.now(), files })
  return files
}

export interface IdeContext {
  files: string[]
  source: string // conteúdo do arquivo aberto; '' quando não dá para saber qual é
}

/** null fora de um editor de código. Só lê arquivos do projeto aberto, nada sai daqui. */
export async function ideContext(process: string, title: string): Promise<IdeContext | null> {
  const dir = EDITORS[process.toLowerCase()]
  if (!dir) return null
  try {
    const storage = await readFile(join(globalThis.process.env.APPDATA ?? '', dir, 'User', 'globalStorage', 'storage.json'), 'utf8')
    const workspace = matchWorkspace(title, storedFolders(storage))
    if (!workspace) return null
    const files = await listFiles(workspace.folder)
    const active = workspace.file && files.find((f) => basename(f) === workspace.file)
    const readable = active && (await stat(active)).size <= MAX_SOURCE_BYTES
    return { files, source: readable ? await readFile(active, 'utf8') : '' }
  } catch (err) {
    console.warn('[ide] projeto não reconhecido', err)
    return null
  }
}
