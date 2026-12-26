import { spawn, type ChildProcess } from 'child_process'
import type { BrowserWindow } from 'electron'

/** Aviso do Windows de que o compositor (DWM) voltou ou mudou. */
export const WM_DWMCOMPOSITIONCHANGED = 0x031e

// O DWM pode voltar segundos depois da queda; repetir numa janela sã não tem efeito.
const script = (handles: string[]): string => `
Add-Type -Name D -Namespace ToVoice -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct BLUR { public uint Flags; public bool Enable; public IntPtr Region; public bool Max; }
[DllImport("dwmapi.dll")] public static extern int DwmEnableBlurBehindWindow(IntPtr h, ref BLUR b);
[DllImport("gdi32.dll")] public static extern IntPtr CreateRectRgn(int l, int t, int r, int b);
'@
$blur = New-Object ToVoice.D+BLUR
$blur.Flags = 3
$blur.Enable = $true
$blur.Region = [ToVoice.D]::CreateRectRgn(0, 0, -1, -1)
foreach ($i in 1..30) {
  foreach ($h in ${handles.join(',')}) { [void][ToVoice.D]::DwmEnableBlurBehindWindow([IntPtr][long]$h, [ref]$blur) }
  Start-Sleep -Seconds 2
}
`

let running: ChildProcess | null = null

/**
 * Quando o driver de vídeo cai, o Windows reinicia o DWM, que esquece quais janelas são
 * transparentes, e o fundo delas fica preto. Refaz a marca sem recriar a janela, para não
 * perder um ditado ou uma reunião em gravação.
 */
export function restoreTransparency(windows: (BrowserWindow | null)[]): void {
  const handles = windows
    .filter((w): w is BrowserWindow => w !== null && !w.isDestroyed())
    .map((w) => w.getNativeWindowHandle().readBigUInt64LE().toString())
  if (handles.length === 0) return
  running?.kill()
  running = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', script(handles)], {
    windowsHide: true,
    stdio: 'ignore'
  })
  running.on('error', (err) => console.error('[janela] transparência não refeita', err))
}

export function stopRestoring(): void {
  running?.kill()
  running = null
}
