import { EventEmitter } from 'events'
import { uIOhook, UiohookKey, type UiohookKeyboardEvent } from 'uiohook-napi'

/**
 * Atalho global via hook de teclado de baixo nível (o globalShortcut do Electron
 * não informa keyup, então não serve para "segure para falar").
 *
 * Gestos:
 *  - segurar o atalho          → push-to-talk (solta = para)
 *  - toque duplo no atalho     → hands-free (próximo toque = para), se não houver atalho próprio
 *  - atalho de mãos livres     → um toque inicia, outro para (a tecla é consumida)
 *  - mãos livres igual a segurar → toque duplo; em tecla comum, a letra do primeiro toque é apagada
 *  - atalhos de reunião e notas → um toque (a tecla é consumida)
 *  - tecla comum (deferStart)  → toque digita a tecla, segurar 250 ms inicia; sem atalho de mãos livres, só com Espaço
 *  - Esc durante o ditado      → cancela
 *  - outra tecla junto do atalho logo no início → cancela (era outro atalho do usuário)
 */

const RIGHT_TO_LEFT: Record<number, number> = {
  [UiohookKey.CtrlRight]: UiohookKey.Ctrl,
  [UiohookKey.AltRight]: UiohookKey.Alt,
  [UiohookKey.ShiftRight]: UiohookKey.Shift,
  [UiohookKey.MetaRight]: UiohookKey.Meta
}

const MODIFIERS = new Set<number>([
  UiohookKey.Ctrl,
  UiohookKey.Alt,
  UiohookKey.Shift,
  UiohookKey.Meta
])

const TAP_MAX_MS = 250
const DOUBLE_TAP_WINDOW_MS = 380
const CONFLICT_WINDOW_MS = 700
// Tempo para a tecla redigitada passar antes de o atalho voltar a consumi-la.
export const REPLAY_MS = 40
// Tecla inofensiva usada para o Windows não abrir o Menu Iniciar ao soltar Win.
const MASK_KEY = UiohookKey.F24

const norm = (k: number): number => RIGHT_TO_LEFT[k] ?? k

export function sameCombo(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((k) => b.includes(k))
}

export interface HotkeyEvents {
  start: () => void
  stop: () => void
  cancel: () => void
  lock: () => void // virou hands-free
}

export class HotkeyManager extends EventEmitter {
  private combo: number[] = []
  private handsFreeCombo: number[] = []
  private meetingCombo: number[] = []
  private notesCombo: number[] = []
  private transforms: { id: string; combo: number[] }[] = []
  private doubleTapOnHold = false
  private lastHoldTap = 0
  private pressed = new Set<number>()
  private comboDown = false
  private downAt = 0
  private dictating = false
  private handsFree = false
  private awaitingSecondTap: NodeJS.Timeout | null = null
  private holdTimer: NodeJS.Timeout | null = null
  // o Windows não repete uma tecla ainda descida, então a redigitação espera soltar
  private tapOnRelease = false
  private suppressUntil = 0
  /** Tecla consumida pelo Windows: toque curto digita, só segurar inicia o ditado. */
  deferStart = false
  private recording: ((combo: number[]) => void) | null = null
  private recorded = new Set<number>()

  constructor(combo: number[]) {
    super()
    this.setCombo(combo)
    uIOhook.on('keydown', (e) => this.onDown(e))
    uIOhook.on('keyup', (e) => this.onUp(e))
  }

  startHook(): void {
    uIOhook.start()
  }

  stopHook(): void {
    uIOhook.stop()
  }

  setCombo(combo: number[]): void {
    this.combo = [...new Set(combo.map(norm))]
  }

  /** Mãos livres igual ao atalho de segurar vira toque duplo nele. */
  setExtraCombos(handsFree: number[], meeting: number[], notes: number[] = []): void {
    const combo = [...new Set(handsFree.map(norm))]
    this.doubleTapOnHold = sameCombo(combo, this.combo)
    this.handsFreeCombo = this.doubleTapOnHold ? [] : combo
    this.meetingCombo = [...new Set(meeting.map(norm))]
    this.notesCombo = [...new Set(notes.map(norm))]
  }

  setTransforms(transforms: { id: string; hotkey: number[] }[]): void {
    this.transforms = transforms.map(({ id, hotkey }) => ({ id, combo: [...new Set(hotkey.map(norm))] }))
  }

  /** Copiar e colar com o atalho ainda apertado viraria outro atalho. */
  async released(timeoutMs = 1500): Promise<void> {
    const limit = Date.now() + timeoutMs
    while (this.pressed.size > 0 && Date.now() < limit) await new Promise((r) => setTimeout(r, 20))
  }

  /** Ignora eventos sintéticos (ex.: nosso próprio Ctrl+V) por um instante. */
  suppress(ms: number): void {
    this.suppressUntil = Date.now() + ms
  }

  /** Avisa que o ditado terminou por outro motivo (erro, timeout...). */
  reset(): void {
    this.dictating = false
    this.handsFree = false
    this.clearSecondTap()
  }

  /** Captura a próxima combinação pressionada (para a tela de configurações). */
  recordCombo(): Promise<number[]> {
    this.recorded.clear()
    return new Promise((resolve) => {
      this.recording = resolve
    })
  }

  cancelRecording(): void {
    this.recording?.([])
    this.recording = null
  }

  private comboHeld(): boolean {
    return this.combo.length > 0 && this.combo.every((k) => this.pressed.has(k))
  }

  private isExactly(combo: number[]): boolean {
    return combo.length === this.pressed.size && combo.length > 0 && combo.every((k) => this.pressed.has(k))
  }

  /** Tecla própria de mãos livres: um toque inicia, outro para. */
  private onHandsFreeKey(): void {
    if (this.dictating && this.handsFree) {
      this.dictating = false
      this.handsFree = false
      this.emit('stop')
    } else if (!this.dictating) {
      this.startHandsFree()
    }
  }

  /** Também chamado pelo clique na barra. */
  startHandsFree(): void {
    if (this.dictating) return
    this.dictating = true
    this.handsFree = true
    this.emit('startHandsFree')
  }

  /** Apaga a letra que o primeiro toque digitou. shortcut: assume foco em campo de texto. */
  eraseTyped(): void {
    if (!typesCharacter(this.combo)) return
    this.suppress(REPLAY_MS)
    uIOhook.keyTap(UiohookKey.Backspace)
  }

  /** Cancela a espera de "segurar"; diz se ela estava pendente. */
  private clearHold(): boolean {
    if (!this.holdTimer) return false
    clearTimeout(this.holdTimer)
    this.holdTimer = null
    return true
  }

  /** Redigita a tecla do atalho depois de um toque curto. */
  replayTap(): void {
    const key = this.combo.find((k) => !MODIFIERS.has(k))
    if (key === undefined) return
    this.suppress(REPLAY_MS)
    uIOhook.keyTap(key, this.combo.filter((k) => MODIFIERS.has(k) && !this.pressed.has(k)))
  }

  private clearSecondTap(): void {
    if (this.awaitingSecondTap) clearTimeout(this.awaitingSecondTap)
    this.awaitingSecondTap = null
  }

  private onDown(e: UiohookKeyboardEvent): void {
    const k = norm(e.keycode)
    if (k === MASK_KEY) return
    if (Date.now() < this.suppressUntil) return

    if (this.recording) {
      this.recorded.add(k)
      this.pressed.add(k)
      return
    }

    this.emit('activity')

    if (k === UiohookKey.Escape && this.dictating) {
      this.dictating = false
      this.handsFree = false
      this.clearSecondTap()
      this.emit('cancel')
      return
    }

    if (this.pressed.has(k)) return // auto-repeat
    this.pressed.add(k)

    if (this.isExactly(this.notesCombo)) {
      this.emit('notes')
      return
    }
    if (this.isExactly(this.meetingCombo)) {
      this.emit('meeting')
      return
    }
    const transform = this.transforms.find((t) => this.isExactly(t.combo))
    if (transform) {
      this.emit('transform', transform.id)
      return
    }
    if (this.isExactly(this.handsFreeCombo)) {
      this.onHandsFreeKey()
      return
    }

    // digitação rápida com outra tecla ainda descida: não é atalho, mas o Windows já consumiu a tecla
    if (this.deferStart && !this.comboDown && this.comboHeld()) {
      const extra = [...this.pressed].filter((p) => !this.combo.includes(p))
      if (extra.length > 0 && !extra.some((p) => MODIFIERS.has(p))) {
        this.tapOnRelease = true
        return
      }
    }

    if (!this.comboDown && this.comboHeld() && this.pressed.size === this.combo.length) {
      this.comboDown = true
      this.downAt = Date.now()
      this.maskStartMenu()

      if (this.awaitingSecondTap) {
        // segundo toque dentro da janela → trava em hands-free
        this.clearSecondTap()
        this.handsFree = true
        this.emit('lock')
        return
      }
      if (this.dictating && this.handsFree) {
        this.dictating = false
        this.handsFree = false
        this.emit('stop')
        return
      }
      if (this.deferStart && !this.dictating && Date.now() - this.lastHoldTap < DOUBLE_TAP_WINDOW_MS) {
        this.lastHoldTap = 0
        this.eraseTyped()
        this.startHandsFree()
        return
      }
      if (this.deferStart && !this.dictating) {
        this.holdTimer = setTimeout(() => {
          this.holdTimer = null
          this.dictating = true
          this.emit('start')
        }, TAP_MAX_MS)
        return
      }
      if (!this.dictating) {
        this.dictating = true
        this.emit('start')
      }
      return
    }

    // shortcut: outra tecla já chegou ao app, então a letra sai depois dela; bloquear exigiria hook nativo
    if (this.comboDown && !this.combo.includes(k) && this.clearHold()) {
      this.comboDown = false
      this.tapOnRelease = true
      return
    }

    // atalho + Espaço → trava em hands-free (mesmo gesto do Wispr: Ctrl+Win+Space)
    if (this.comboDown && this.dictating && !this.handsFree && k === UiohookKey.Space) {
      this.handsFree = true
      this.emit('lock')
      return
    }

    // outra tecla junto do atalho: o usuário estava fazendo outro atalho
    if (this.comboDown && !this.combo.includes(k)) {
      this.comboDown = false
      if (this.dictating && !this.handsFree && Date.now() - this.downAt < CONFLICT_WINDOW_MS) {
        this.dictating = false
        this.emit('cancel')
      }
    }
  }

  private onUp(e: UiohookKeyboardEvent): void {
    const k = norm(e.keycode)
    if (k === MASK_KEY) return
    this.pressed.delete(k)

    if (this.recording) {
      if (this.pressed.size === 0 && this.recorded.size > 0) {
        const combo = [...this.recorded].sort(
          (a, b) => Number(MODIFIERS.has(b)) - Number(MODIFIERS.has(a))
        )
        const done = this.recording
        this.recording = null
        done(combo)
      }
      return
    }

    if (this.tapOnRelease && this.combo.includes(k)) {
      this.tapOnRelease = false
      this.emit('tap')
      return
    }

    if (!this.comboDown || !this.combo.includes(k)) return
    this.comboDown = false
    if (this.clearHold()) {
      if (this.doubleTapOnHold) this.lastHoldTap = Date.now()
      this.emit('tap')
      return
    }
    if (!this.dictating || this.handsFree) return

    const held = Date.now() - this.downAt
    if (!this.deferStart && held < TAP_MAX_MS) {
      if (this.handsFreeCombo.length > 0) {
        this.dictating = false
        this.emit('cancel') // mãos livres tem atalho próprio, este toque não espera o segundo
        return
      }
      // toque rápido: espera um possível segundo toque antes de decidir
      this.awaitingSecondTap = setTimeout(() => {
        this.awaitingSecondTap = null
        if (this.dictating && !this.handsFree) {
          this.dictating = false
          this.emit('cancel') // toque único curto demais para ser ditado
        }
      }, DOUBLE_TAP_WINDOW_MS)
      return
    }
    this.dictating = false
    this.emit('stop')
  }

  private maskStartMenu(): void {
    if (!this.combo.includes(UiohookKey.Meta)) return
    try {
      uIOhook.keyTap(MASK_KEY)
    } catch (err) {
      console.warn('[hotkeys] falha ao mascarar tecla Win', err)
    }
  }
}

const KEY_NAMES: Record<number, string> = {
  [UiohookKey.Ctrl]: 'Ctrl',
  [UiohookKey.Alt]: 'Alt',
  [UiohookKey.Shift]: 'Shift',
  [UiohookKey.Meta]: 'Win',
  [UiohookKey.Space]: 'Espaço',
  [UiohookKey.Escape]: 'Esc',
  [UiohookKey.Enter]: 'Enter',
  [UiohookKey.Tab]: 'Tab',
  [UiohookKey.CapsLock]: 'CapsLock',
  [UiohookKey.Backspace]: 'Backspace'
}

const reverseKeyMap = new Map<number, string>(
  Object.entries(UiohookKey).map(([name, code]) => [code as number, name])
)

const ACCELERATOR_NAMES: Record<string, string> = {
  Ctrl: 'Control',
  Meta: 'Super',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Enter: 'Return',
  Escape: 'Esc',
  Semicolon: ';',
  Equal: '=',
  Comma: ',',
  Minus: '-',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  BracketLeft: '[',
  Backslash: '\\',
  BracketRight: ']',
  Quote: "'"
}

/**
 * Accelerator com que o Windows consome a tecla do atalho, ou null quando ela
 * mantém a função normal (Ctrl, Alt, Shift, Win, Tab, CapsLock).
 */
export function comboAccelerator(combo: number[]): string | null {
  const rest = combo.filter((k) => !MODIFIERS.has(k))
  // shortcut: accelerator só aceita uma tecla comum, combinações com duas continuam digitando
  if (rest.length !== 1 || rest[0] === UiohookKey.Tab || rest[0] === UiohookKey.CapsLock) return null
  const name = (k: number): string => {
    const key = reverseKeyMap.get(k) ?? ''
    return ACCELERATOR_NAMES[key] ?? key.replace(/^Numpad(\d)$/, 'num$1')
  }
  return [...combo.filter((k) => MODIFIERS.has(k)), rest[0]].map(name).join('+')
}

const TYPING_KEY = /^([A-Z0-9]|Numpad\d|Space|Semicolon|Equal|Comma|Minus|Period|Slash|Backquote|BracketLeft|Backslash|BracketRight|Quote)$/

/** Se apertar este atalho escreve algo no campo de texto em foco. */
export function typesCharacter(combo: number[]): boolean {
  const rest = combo.filter((k) => !MODIFIERS.has(k))
  return (
    rest.length === 1 &&
    combo.every((k) => k === rest[0] || k === UiohookKey.Shift) &&
    TYPING_KEY.test(reverseKeyMap.get(rest[0]) ?? '')
  )
}

export function comboLabel(combo: number[]): string {
  return combo.map((k) => KEY_NAMES[k] ?? reverseKeyMap.get(k) ?? `#${k}`).join(' + ')
}
