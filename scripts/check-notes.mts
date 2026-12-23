// Autoteste das notas: node --no-warnings scripts/check-notes.mts
import assert from 'node:assert/strict'
import type { Note } from '../src/shared/types.ts'
import { filterNotes, noteLabel, sortNotes } from '../src/shared/notes.ts'
import { ForegroundWindow, isNoTextWindow } from '../src/main/foreground.ts'

const note = (over: Partial<Note>): Note => ({ id: 'n', title: '', content: '', pinned: false, createdAt: 0, modifiedAt: 0, ...over })

const a = note({ id: 'a', modifiedAt: 1 })
const b = note({ id: 'b', modifiedAt: 3 })
const pinned = note({ id: 'p', modifiedAt: 2, pinned: true })
assert.deepEqual(sortNotes([a, b, pinned]).map((n) => n.id), ['p', 'b', 'a'], 'fixadas primeiro, depois mais recentes')
assert.deepEqual([a, b].map((n) => n.id), ['a', 'b'], 'ordenar não altera a lista original')

const notes = [note({ id: '1', title: 'Reunião', content: 'contrato' }), note({ id: '2', content: 'Ação urgente' })]
assert.deepEqual(filterNotes(notes, 'REUNIAO').map((n) => n.id), ['1'], 'busca ignora maiúsculas e acentos')
assert.deepEqual(filterNotes(notes, 'acao').map((n) => n.id), ['2'], 'busca no conteúdo')
assert.equal(filterNotes(notes, '  ').length, 2, 'busca vazia mostra tudo')

assert.equal(noteLabel(note({ title: ' Ideias ' })), 'Ideias')
assert.equal(noteLabel(note({ content: '\n\n  primeira linha\nsegunda' })), 'primeira linha')
assert.equal(noteLabel(note({})), 'Nota sem título')

// só desvia para nota onde com certeza não há campo de texto
for (const c of ['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']) assert.equal(isNoTextWindow(c), true, c)
for (const c of ['Chrome_WidgetWin_1', 'Notepad', 'CabinetWClass', '']) assert.equal(isNoTextWindow(c), false, c)

const fg = new ForegroundWindow()
fg.start()
let name: string | null = null
for (let i = 0; i < 40 && name === null; i++) {
  name = await fg.className()
  if (name === null) await new Promise((r) => setTimeout(r, 250))
}
assert.equal(typeof name, 'string', 'o processo auxiliar responde com a classe da janela em foco')
const info = await fg.query()
assert.ok(info && Number.isInteger(info.rect.width) && Number.isInteger(info.rect.x), 'devolve o retângulo da janela em foco')
const started = Date.now()
for (let i = 0; i < 5; i++) await fg.className()
assert.ok(Date.now() - started < 1500, 'consulta rápida o bastante para rodar a cada ditado')
fg.stop()
assert.equal(await fg.className(), null, 'parado, não trava: devolve null e o ditado cola normalmente')

console.log('notes: ok')
process.exit(0)
