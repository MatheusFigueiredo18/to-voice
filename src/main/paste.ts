import { clipboard, type NativeImage } from 'electron'
import { uIOhook, UiohookKey } from 'uiohook-napi'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

interface ClipboardSnapshot {
  text: string
  html: string
  rtf: string
  image: NativeImage
}

function snapshot(): ClipboardSnapshot {
  return {
    text: clipboard.readText(),
    html: clipboard.readHTML(),
    rtf: clipboard.readRTF(),
    image: clipboard.readImage()
  }
}

function restore(s: ClipboardSnapshot): void {
  if (!s.text && !s.html && !s.rtf && s.image.isEmpty()) {
    clipboard.clear()
    return
  }
  clipboard.write({
    text: s.text || undefined,
    html: s.html || undefined,
    rtf: s.rtf || undefined,
    image: s.image.isEmpty() ? undefined : s.image
  })
}

function releaseModifiers(): void {
  // solta modificadores que possam ter ficado "presos" logicamente
  for (const k of [UiohookKey.Meta, UiohookKey.Alt, UiohookKey.Shift]) uIOhook.keyToggle(k, 'up')
}

/** Texto selecionado no app em foco, sem mexer no clipboard do usuário. '' = nada selecionado. */
export async function copySelection(beforeKeys?: () => void): Promise<string> {
  const saved = snapshot()
  clipboard.clear()
  releaseModifiers()
  beforeKeys?.()
  // Ctrl+Insert copia como Ctrl+C, mas não interrompe o programa quando o foco é um terminal
  uIOhook.keyTap(UiohookKey.Insert, [UiohookKey.Ctrl])
  let text = ''
  for (let i = 0; i < 20 && !text; i++) {
    await sleep(30)
    text = clipboard.readText()
  }
  restore(saved)
  return text
}

/**
 * Insere texto no app em foco: salva o clipboard, cola com Ctrl+V e restaura.
 * Mesma estratégia do helper nativo do Wispr (DelayedClipboardManager).
 */
export async function pasteText(text: string, beforeKeys?: () => void): Promise<void> {
  const saved = snapshot()
  clipboard.writeText(text)
  await sleep(30)

  releaseModifiers()
  beforeKeys?.()
  uIOhook.keyTap(UiohookKey.V, [UiohookKey.Ctrl])

  // apps lentos (Electron, navegadores) leem o clipboard com atraso
  await sleep(450)
  if (clipboard.readText() === text) restore(saved)
}

export function pressEnter(beforeKeys?: () => void): void {
  releaseModifiers()
  beforeKeys?.()
  uIOhook.keyTap(UiohookKey.Enter)
}
