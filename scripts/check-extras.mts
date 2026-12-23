// Autoteste de agenda, chamadas, código, MCP e importação: node --no-warnings scripts/check-extras.mts
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { calendarUrl, dueEvent, parseCalendar } from '../src/main/calendar.ts'
import { matchWorkspace, spokenIdentifiers, storedFolders, tagFiles } from '../src/main/ide.ts'
import { updateConfig } from '../src/main/mcpSetup.ts'
import { callApp, MeetingDetector } from '../src/main/meetingDetector.ts'
import { takeEnterCommand } from '../src/main/textProcessing.ts'
import { exportData, parseImport } from '../src/main/transfer.ts'
import { milestone } from '../src/shared/stats.ts'

// ---- agenda
const zone = `BEGIN:VTIMEZONE\nTZID:America/Sao_Paulo\nBEGIN:STANDARD\nTZOFFSETFROM:-0300\nTZOFFSETTO:-0300\nDTSTART:19700101T000000\nEND:STANDARD\nEND:VTIMEZONE`
const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', zone,
  'BEGIN:VEVENT\nUID:semanal\nSUMMARY:Semanal\nDTSTART;TZID=America/Sao_Paulo:20260105T100000\nDTEND;TZID=America/Sao_Paulo:20260105T110000\nRRULE:FREQ=WEEKLY\nEXDATE;TZID=America/Sao_Paulo:20260119T100000\nEND:VEVENT',
  'BEGIN:VEVENT\nUID:semanal\nRECURRENCE-ID;TZID=America/Sao_Paulo:20260126T100000\nSUMMARY:Semanal adiada\nDTSTART;TZID=America/Sao_Paulo:20260126T150000\nDTEND;TZID=America/Sao_Paulo:20260126T160000\nEND:VEVENT',
  'BEGIN:VEVENT\nUID:unica\nSUMMARY:Proposta\nLOCATION:https://meet.google.com/abc-defg-hij\nDTSTART:20260113T120000Z\nDTEND:20260113T123000Z\nEND:VEVENT',
  'BEGIN:VEVENT\nUID:feriado\nSUMMARY:Feriado\nDTSTART;VALUE=DATE:20260113\nDTEND;VALUE=DATE:20260114\nEND:VEVENT',
  'BEGIN:VEVENT\nUID:cancelada\nSTATUS:CANCELLED\nSUMMARY:Cancelada\nDTSTART:20260113T140000Z\nDTEND:20260113T150000Z\nEND:VEVENT',
  'END:VCALENDAR'].join('\n').replace(/\n/g, '\r\n')
const events = parseCalendar(ics, Date.UTC(2026, 0, 11), Date.UTC(2026, 0, 31))
assert.deepEqual(events.map((e) => [e.title, new Date(e.start).toISOString()]), [
  ['Semanal', '2026-01-12T13:00:00.000Z'],
  ['Proposta', '2026-01-13T12:00:00.000Z'],
  ['Semanal adiada', '2026-01-26T18:00:00.000Z']
], 'repetição, exceção, folga, dia inteiro e cancelada')
assert.equal(events[1].url, 'https://meet.google.com/abc-defg-hij')
const start = events[1].start
assert.equal(dueEvent(events, start - 61_000, 1, new Set()), undefined, 'cedo demais')
assert.equal(dueEvent(events, start - 59_000, 1, new Set())?.title, 'Proposta')
assert.equal(dueEvent(events, start, 1, new Set([events[1].id])), undefined, 'avisa uma vez só')
assert.equal(calendarUrl('webcal://x.com/a.ics'), 'https://x.com/a.ics')
assert.throws(() => calendarUrl('http://x.com/a.ics'))
assert.throws(() => calendarUrl('file:///c:/a.ics'))

// ---- chamadas
assert.equal(callApp(['To Voice']), null)
assert.equal(callApp(['explorer', 'ms-teams']), 'O Teams')
const d = new MeetingDetector()
assert.equal(d.step('O Zoom'), null, 'um instante de microfone não é chamada')
assert.deepEqual(d.step('O Zoom'), { kind: 'started', app: 'O Zoom' })
assert.equal(d.step('O Zoom'), null, 'avisa uma vez')
assert.equal(d.step(null), null)
assert.equal(d.step('O Zoom'), null, 'queda curta não encerra')
for (let i = 0; i < 3; i++) assert.equal(d.step(null), null)
assert.deepEqual(d.step(null), { kind: 'ended' })

// ---- código
const files = ['C:/p/src/index.ts', 'C:/p/src/MeetingStore.tsx', 'C:/p/src/Store.tsx', 'C:/p/.env']
assert.equal(tagFiles('Abre o index ponto ts e o meeting store.tsx, por favor.', files), 'Abre o @index.ts e o @MeetingStore.tsx, por favor.')
assert.equal(tagFiles('veja index.ts', files), 'veja @index.ts')
assert.equal(tagFiles('já marcado @index.ts em src/index.ts', files), 'já marcado @index.ts em src/index.ts')
assert.equal(tagFiles('o index da página', files), 'o index da página')
const source = 'const getUserName = () => user; class MeetingStore {} const total = 1; let max_retry_count'
assert.deepEqual(spokenIdentifiers('chama o get user name e o max retry count do total', source), ['getUserName', 'max_retry_count'])
assert.deepEqual(spokenIdentifiers('o nome do usuário', source), [])
const folders = storedFolders('{"a":{"folder":"file:///c%3A/dev/meu-app"},"b":"file:///c%3A/dev/app"}')
assert.equal(folders.length, 2)
assert.equal(matchWorkspace('● main.ts - meu-app - Visual Studio Code', folders)?.file, 'main.ts')
assert.match(matchWorkspace('app - Cursor', folders)!.folder, /dev.app$/)
assert.equal(matchWorkspace('main.ts - outro - Cursor', folders), null)

// ---- enter
assert.deepEqual(takeEnterCommand('Bom dia, aperte Enter.'), { text: 'Bom dia', enter: true })
assert.deepEqual(takeEnterCommand('aperta enter'), { text: '', enter: true })
assert.equal(takeEnterCommand('aperte enter para continuar').enter, false)

// ---- marcos
assert.equal(milestone({ words: 990, streak: 1 }, { words: 1010, streak: 1 }), '1.000 palavras ditadas')
assert.equal(milestone({ words: 1010, streak: 1 }, { words: 1020, streak: 1 }), null)
assert.equal(milestone({ words: 5, streak: 6 }, { words: 6, streak: 7 }), '7 dias seguidos ditando')

// ---- importar e exportar
const data = { dictionary: [{ phrase: 'Spoke', variants: ['Spock'] }], snippets: [{ trigger: 'meu link', text: 'https://a.com\nb' }] }
assert.deepEqual(parseImport(exportData([{ id: '1', ...data.dictionary[0] }], [{ id: '1', ...data.snippets[0] }])), data)
assert.deepEqual(parseImport('\uFEFFROAS\r\nmeu pix; 123 \r\n\r\n'), { dictionary: [{ phrase: 'ROAS', variants: [] }], snippets: [{ trigger: 'meu pix', text: '123' }] })
assert.throws(() => parseImport('{quebrado'))

// ---- configuração dos apps de IA
const file = join(mkdtempSync(join(tmpdir(), 'to-voice-')), 'config.json')
const server = { command: 'x.exe', args: ['a'], env: {} }
writeFileSync(file, JSON.stringify({ tema: 'escuro', mcpServers: { outro: { command: 'y' } } }))
updateConfig(file, server)
assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { tema: 'escuro', mcpServers: { outro: { command: 'y' }, 'to-voice': server } })
updateConfig(file, null)
assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { tema: 'escuro', mcpServers: { outro: { command: 'y' } } }, 'remover só tira o nosso')
writeFileSync(file, '{ // comentário\n}')
assert.throws(() => updateConfig(file, server))
assert.equal(readFileSync(file, 'utf8'), '{ // comentário\n}', 'arquivo que não entendemos fica intacto')

console.log('extras ok')
