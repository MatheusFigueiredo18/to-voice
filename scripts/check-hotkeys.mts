// Autoteste do mapeamento de atalhos: node scripts/check-hotkeys.mts
import assert from 'node:assert/strict'
import { HotkeyManager, comboAccelerator, typesCharacter } from '../src/main/hotkeys.ts'

const CTRL = 29, ALT = 56, SHIFT = 42, WIN = 3675, TAB = 15, CAPS = 58
const K = 37, J = 36, F7 = 65, F9 = 67, SPACE = 57, SEMICOLON = 39, NUM1 = 79, LEFT = 57419

// tecla comum: o Windows consome
assert.equal(comboAccelerator([K]), 'K')
assert.equal(comboAccelerator([F7]), 'F7')
assert.equal(comboAccelerator([SPACE]), 'Space')
assert.equal(comboAccelerator([SEMICOLON]), ';')
assert.equal(comboAccelerator([NUM1]), 'num1')
assert.equal(comboAccelerator([LEFT]), 'Left')
assert.equal(comboAccelerator([CTRL, ALT, F7]), 'Control+Alt+F7')
assert.equal(comboAccelerator([WIN, K]), 'Super+K')

// só modificadores, Tab e CapsLock: mantêm a função normal
assert.equal(comboAccelerator([CTRL, WIN]), null)
assert.equal(comboAccelerator([SHIFT]), null)
assert.equal(comboAccelerator([TAB]), null)
assert.equal(comboAccelerator([CAPS]), null)
assert.equal(comboAccelerator([CTRL, TAB]), null)

// duas teclas comuns: um accelerator não representa, continua digitando
assert.equal(comboAccelerator([K, J]), null)

// tecla comum: toque digita, segurar fala
const m = new HotkeyManager([K]) as unknown as HotkeyManager & {
  onDown(e: { keycode: number }): void
  onUp(e: { keycode: number }): void
}
m.deferStart = true
const events: string[] = []
for (const e of ['start', 'stop', 'cancel', 'lock', 'tap']) m.on(e, () => events.push(e))
const down = (keycode: number): void => m.onDown({ keycode })
const up = (keycode: number): void => m.onUp({ keycode })
const hold = (): Promise<void> => new Promise((r) => setTimeout(r, 300))
const take = (): string => events.splice(0).join(',')

down(K); up(K)
assert.equal(take(), 'tap', 'toque curto digita')

down(K); down(K); down(K); await hold(); down(K); up(K)
assert.equal(take(), 'start,stop', 'auto-repetição não duplica; segurar dita')

// a tecla ainda descida não redigita: o tap só pode sair ao soltar
down(J); down(K); up(J)
assert.equal(take(), '', 'rollover: espera soltar a tecla do atalho')
up(K)
assert.equal(take(), 'tap', 'rollover: outra tecla descida ao apertar o atalho')

down(K); down(J)
assert.equal(take(), '', 'rollover: espera soltar a tecla do atalho')
up(K); up(J)
assert.equal(take(), 'tap', 'rollover: outra tecla depois do atalho')

down(SHIFT); down(K); up(K); up(SHIFT)
assert.equal(take(), '', 'Shift+K não é o atalho e o Windows já digita')

down(K); await hold(); down(SPACE); up(SPACE); up(K)
assert.equal(take(), 'start,lock', 'segurar + Espaço trava em mãos livres')
down(K); up(K)
assert.equal(take(), 'stop', 'em mãos livres o toque para, não digita')

// atalhos separados: mãos livres em J (digita e apaga), reunião em F9
const erased: number[] = []
const realErase = m.eraseTyped.bind(m)
m.eraseTyped = (): void => { erased.push(1) } // não enviar Backspace de verdade no teste
m.setExtraCombos([J], [F9])
for (const e of ['startHandsFree', 'meeting']) m.on(e, () => events.push(e))
const tap = (k: number): void => { down(k); up(k) }

tap(J)
assert.equal(take(), 'startHandsFree', 'tecla própria: um toque inicia')
tap(J)
assert.equal(take(), 'stop', 'tecla própria: um toque para')
assert.deepEqual(erased.splice(0), [], 'a tecla é consumida, nada a apagar')

tap(F9)
assert.equal(take(), 'meeting', 'reunião aciona com um toque')
down(F9); down(F9); down(F9); up(F9)
assert.equal(take(), 'meeting', 'auto-repetição não aciona de novo')

tap(K)
assert.equal(take(), 'tap', 'K segue digitando no toque')

const c = new HotkeyManager([CTRL, WIN]) as typeof m
c.setExtraCombos([J], [])
for (const e of ['start', 'stop', 'cancel']) c.on(e, () => events.push(e))
c.onDown({ keycode: CTRL }); c.onDown({ keycode: WIN }); c.onUp({ keycode: WIN }); c.onUp({ keycode: CTRL })
assert.equal(take(), 'start,cancel', 'com mãos livres próprio, toque curto cancela sem esperar o segundo')

// mãos livres igual a segurar: dois toques, e a letra do primeiro é apagada
const same = new HotkeyManager([K]) as typeof m
same.deferStart = true
same.eraseTyped = m.eraseTyped
same.setExtraCombos([K], [])
for (const e of ['startHandsFree', 'stop', 'tap']) same.on(e, () => events.push(e))
const tapSame = (): void => { same.onDown({ keycode: K }); same.onUp({ keycode: K }) }
tapSame()
assert.equal(take(), 'tap', 'primeiro toque digita')
tapSame()
assert.equal(take(), 'startHandsFree', 'segundo toque inicia')
assert.deepEqual(erased.splice(0), [1], 'apaga a letra do primeiro toque')
tapSame()
assert.equal(take(), 'stop', 'mais um toque para')
await hold(); await hold()
tapSame(); await hold(); await hold(); tapSame()
assert.equal(take(), 'tap,tap', 'toques distantes só digitam')

// sem atalho de mãos livres, kkkk continua sendo digitação
const plain = new HotkeyManager([K]) as typeof m
plain.deferStart = true
plain.setExtraCombos([], [])
for (const e of ['startHandsFree', 'tap']) plain.on(e, () => events.push(e))
for (let i = 0; i < 4; i++) { plain.onDown({ keycode: K }); plain.onUp({ keycode: K }) }
assert.equal(take(), 'tap,tap,tap,tap', 'kkkk não inicia mãos livres')

m.eraseTyped = realErase
assert.equal(typesCharacter([J]), true)
assert.equal(typesCharacter([SHIFT, J]), true)
assert.equal(typesCharacter([SPACE]), true)
assert.equal(typesCharacter([F9]), false)
assert.equal(typesCharacter([CTRL, J]), false)
assert.equal(typesCharacter([CTRL, ALT]), false)

console.log('hotkeys: ok')
process.exit(0)
