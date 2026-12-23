// Servidor MCP por stdio: o app de IA abre este arquivo com o próprio To Voice.exe no modo Node.
// Só lê as reuniões do disco; ditados, chave e configurações ficam de fora.
import { join } from 'path'
import { createInterface } from 'readline'
import type { MeetingDetail } from '../shared/types'
import { meetingContext } from './meetingAsk'
import { meetingReportText } from './meetingReport'
import { MeetingStore } from './meetings'
import { buildTranscript, meetingStatus } from './meetingText'

const store = new MeetingStore(join(process.argv[2], 'meetings'))
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const TOOLS = [
  {
    name: 'list_meetings',
    description: 'Lista as reuniões gravadas no To Voice, da mais recente para a mais antiga, com id, título, data, duração, pasta e resumo.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Padrão 20' } } }
  },
  {
    name: 'get_meeting',
    description: 'Resumo, tarefas, anotações e transcrição completa de uma reunião.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'id vindo de list_meetings' } }, required: ['id'] }
  },
  {
    name: 'search_meetings',
    description: 'Procura palavras em todas as reuniões e devolve os trechos que as citam.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }
  }
].map((tool) => ({ ...tool, annotations: { readOnlyHint: true } }))

function detail(id: string): MeetingDetail | null {
  const meeting = store.get(id)
  return meeting && { meeting, status: meetingStatus(meeting), transcript: buildTranscript(meeting) }
}

function call(name: string, args: Record<string, unknown>): string {
  if (name === 'list_meetings') {
    const limit = Math.min(100, Math.max(1, Number(args.limit) || 20))
    return JSON.stringify(
      store.list().slice(0, limit).map((m) => ({
        id: m.id,
        title: m.title,
        date: new Date(m.startedAt).toISOString(),
        minutes: Math.round(m.durationMs / 60_000),
        folder: m.folder ?? null,
        summary: m.analysis?.status === 'ready' ? m.analysis.summary : []
      }))
    )
  }
  if (name === 'get_meeting') {
    const found = detail(String(args.id))
    if (!found) throw new Error('Reunião não encontrada')
    const notes = found.meeting.notes?.trim()
    return meetingReportText(found) + (notes ? `\n\nAnotações\n${notes}` : '')
  }
  if (name === 'search_meetings') {
    const query = String(args.query ?? '').trim()
    if (!query) throw new Error('Informe o que procurar')
    return meetingContext(store.list().flatMap((m) => detail(m.id) ?? []), query, 20_000) || 'Nenhuma reunião gravada.'
  }
  throw new Error(`Ferramenta desconhecida: ${name}`)
}

interface Request {
  id?: string | number
  method?: string
  params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> }
}

function respond({ method, params }: Request): { result: unknown } | { error: { code: number; message: string } } {
  if (method === 'initialize') {
    const asked = params?.protocolVersion ?? ''
    return {
      result: {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[1],
        capabilities: { tools: {} },
        serverInfo: { name: 'to-voice', version: '1.0.0' }
      }
    }
  }
  if (method === 'ping') return { result: {} }
  if (method === 'tools/list') return { result: { tools: TOOLS } }
  if (method === 'tools/call') {
    try {
      return { result: { content: [{ type: 'text', text: call(params?.name ?? '', params?.arguments ?? {}) }] } }
    } catch (err) {
      return { result: { content: [{ type: 'text', text: (err as Error).message }], isError: true } }
    }
  }
  return { error: { code: -32601, message: 'Método não suportado' } }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let request: Request
  try {
    request = JSON.parse(line) as Request
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } }) + '\n')
    return
  }
  if (request.id === undefined) return // notificação não tem resposta
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...respond(request) }) + '\n')
})
