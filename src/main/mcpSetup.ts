import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import type { McpClient, McpStatus } from '../shared/types'

const NAME = 'to-voice'

export interface McpServer {
  command: string
  args: string[]
  env: Record<string, string>
}

interface Config {
  mcpServers?: Record<string, unknown>
}

function readConfig(file: string): Config {
  if (!existsSync(file)) return {}
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  if (!text.trim()) return {}
  const value = JSON.parse(text) as Config
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('formato inesperado')
  return value
}

/** Põe ou tira o To Voice da lista, sem tocar no resto do arquivo. A cópia anterior fica ao lado. */
export function updateConfig(file: string, server: McpServer | null): void {
  let config: Config
  try {
    config = readConfig(file)
  } catch {
    throw new Error('O arquivo de configuração desse app está com erro. Corrija antes de adicionar')
  }
  const { [NAME]: _old, ...others } = config.mcpServers ?? {}
  mkdirSync(dirname(file), { recursive: true })
  if (existsSync(file)) copyFileSync(file, `${file}.antes-do-to-voice`)
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify({ ...config, mcpServers: server ? { ...others, [NAME]: server } : others }, null, 2))
  renameSync(tmp, file)
}

/** Onde cada app guarda a lista de servidores; null = app não instalado. */
export function configFile(client: McpClient): string | null {
  if (client === 'cursor') {
    const dir = join(process.env.USERPROFILE ?? '', '.cursor')
    return existsSync(dir) ? join(dir, 'mcp.json') : null
  }
  // o Claude da Microsoft Store lê uma pasta própria, não a %APPDATA% normal
  const packages = join(process.env.LOCALAPPDATA ?? '', 'Packages')
  const store = existsSync(packages) ? readdirSync(packages).find((p) => /^Claude_/.test(p)) : undefined
  if (store) return join(packages, store, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json')
  const dir = join(process.env.APPDATA ?? '', 'Claude')
  return existsSync(dir) ? join(dir, 'claude_desktop_config.json') : null
}

export function clientStatus(client: McpClient): McpStatus {
  const file = configFile(client)
  if (!file) return 'missing'
  try {
    return readConfig(file).mcpServers?.[NAME] ? 'added' : 'available'
  } catch {
    return 'available'
  }
}

/** Comandos e JSON para quem configura à mão. */
export function manualSetup(server: McpServer): { claudeCode: string; codex: string; json: string } {
  const env = Object.entries(server.env).map(([k, v]) => `${k}=${v}`).join(' ')
  const run = [server.command, ...server.args].map((a) => `"${a}"`).join(' ')
  return {
    claudeCode: `claude mcp add ${NAME} -s user -e ${env} -- ${run}`,
    codex: `codex mcp add ${NAME} --env ${env} -- ${run}`,
    json: JSON.stringify({ mcpServers: { [NAME]: server } }, null, 2)
  }
}
