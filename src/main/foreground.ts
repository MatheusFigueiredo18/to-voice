import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'

const REPLY_TIMEOUT_MS = 250

// shortcut: só reconhece área de trabalho e barra de tarefas; campos em navegador e Electron exigem UI Automation
const NO_TEXT_WINDOWS = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd'])

export function isNoTextWindow(className: string): boolean {
  return NO_TEXT_WINDOWS.has(className)
}

// Processo mantido aberto: compilar o Add-Type leva segundos, responder leva milissegundos.
const SCRIPT = `
Add-Type -Name U -Namespace ToVoice -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr c);
public struct RECT { public int L, T, R, B; }
'@
[void][ToVoice.U]::SetProcessDpiAwarenessContext([IntPtr]-4)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
while ($null -ne [Console]::In.ReadLine()) {
  $window = [ToVoice.U]::GetForegroundWindow()
  $name = New-Object System.Text.StringBuilder 128
  [void][ToVoice.U]::GetClassName($window, $name, 128)
  $r = New-Object ToVoice.U+RECT
  [void][ToVoice.U]::GetWindowRect($window, [ref]$r)
  $title = New-Object System.Text.StringBuilder 256
  [void][ToVoice.U]::GetWindowText($window, $title, 256)
  $id = [uint32]0
  [void][ToVoice.U]::GetWindowThreadProcessId($window, [ref]$id)
  $process = ''
  try { $process = [Diagnostics.Process]::GetProcessById($id).ProcessName } catch {}
  [Console]::Out.WriteLine("$($r.L) $($r.T) $($r.R) $($r.B) $name$([char]9)$process$([char]9)$($title.ToString() -replace '\\s+', ' ')")
  [Console]::Out.Flush()
}
`

export interface ForegroundInfo {
  className: string
  process: string
  title: string // só para reconhecer o site no navegador; nunca é guardado
  rect: { x: number; y: number; width: number; height: number }
}

/** Janela em foco. Sem resposta a tempo devolve null, e o ditado cola normalmente. */
export class ForegroundWindow {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private waiting: ((line: string | null) => void) | null = null

  start(): void {
    const child = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (data: string) => this.onData(data))
    child.on('error', () => { this.child = null })
    child.on('exit', () => { this.child = null })
    child.stdin.on('error', () => { this.child = null })
    this.child = child
  }

  private onData(data: string): void {
    this.buffer += data
    const end = this.buffer.indexOf('\n')
    if (end === -1) return
    const line = this.buffer.slice(0, end).replace(/\r$/, '')
    this.buffer = this.buffer.slice(end + 1)
    this.waiting?.(line)
    this.waiting = null
  }

  async className(): Promise<string | null> {
    return (await this.query())?.className ?? null
  }

  /** Classe e retângulo da janela em foco, em pixels físicos. */
  async query(): Promise<ForegroundInfo | null> {
    const line = await this.request()
    const match = line === null ? null : /^(-?\d+) (-?\d+) (-?\d+) (-?\d+) ?(.*)$/.exec(line)
    if (!match) return null
    const [left, top, right, bottom] = match.slice(1, 5).map(Number)
    const [className, process = '', title = ''] = match[5].split('\t')
    return { className, process, title, rect: { x: left, y: top, width: right - left, height: bottom - top } }
  }

  private request(): Promise<string | null> {
    if (!this.child) return Promise.resolve(null)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting = null
        resolve(null)
      }, REPLY_TIMEOUT_MS)
      this.waiting = (line) => {
        clearTimeout(timer)
        resolve(line)
      }
      this.child?.stdin.write('\n')
    })
  }

  stop(): void {
    this.child?.kill()
    this.child = null
  }
}
