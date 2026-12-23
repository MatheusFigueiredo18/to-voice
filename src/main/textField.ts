import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { mkdirSync } from 'fs'

const REPLY_TIMEOUT_MS = 1500
const MAX_CHARS = 100_000

/**
 * Lê o texto do campo em foco por UI Automation, para ver o que a pessoa corrigiu
 * depois do ditado. Usa a API COM (IUIAutomation): a do .NET (System.Windows.Automation)
 * não enxerga os campos do Chrome, do Electron nem do Bloco de Notas novo.
 * O assembly de interop é gerado uma vez a partir da typelib do UIAutomationCore.dll
 * e guardado em `dir`, porque o PowerShell não referencia assembly só em memória.
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$dir = $env:TOVOICE_UIA_DIR
$dll = Join-Path $dir 'ToVoice.UIA.dll'
if (-not (Test-Path $dll)) {
  Add-Type -TypeDefinition @'
using System;
using System.Reflection;
using System.Runtime.InteropServices;
public static class ToVoiceTlb {
  [DllImport("oleaut32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void LoadTypeLibEx(string file, int kind, [MarshalAs(UnmanagedType.Interface)] out object lib);
  class Sink : ITypeLibImporterNotifySink {
    public void ReportEvent(ImporterEventKind k, int c, string m) {}
    public Assembly ResolveRef(object t) { return null; }
  }
  public static void Save(string dir) {
    object lib;
    LoadTypeLibEx(Environment.SystemDirectory + "\\\\UIAutomationCore.dll", 2, out lib);
    var ab = new TypeLibConverter().ConvertTypeLibToAssembly(lib, System.IO.Path.Combine(dir, "ToVoice.UIA.dll"),
      TypeLibImporterFlags.None, new Sink(), null, null, "ToVoice.UIA", null);
    ab.Save("ToVoice.UIA.dll");
  }
}
'@
  [ToVoiceTlb]::Save($dir)
}
try {
  Add-Type -ReferencedAssemblies $dll -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using ToVoice.UIA;
public static class ToVoiceField {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  static readonly CUIAutomation A = new CUIAutomation();
  public static string Read(int max) {
    try {
      var hwnd = GetForegroundWindow().ToInt64();
      var el = A.GetFocusedElement();
      if (el == null || el.CurrentIsPassword != 0) return "N";
      string text = null;
      if (el.CurrentControlType != 50030) {
        var vp = el.GetCurrentPattern(10002) as IUIAutomationValuePattern;
        if (vp != null && vp.CurrentIsReadOnly == 0) text = vp.CurrentValue;
      }
      if (text == null) {
        var tp = el.GetCurrentPattern(10014) as IUIAutomationTextPattern;
        if (tp != null) text = tp.DocumentRange.GetText(max + 1);
      }
      if (text == null || text.Length > max) return "N";
      return "T " + hwnd + " " + Convert.ToBase64String(Encoding.UTF8.GetBytes(text));
    } catch (Exception e) {
      return "E " + e.Message.Replace("\\r", " ").Replace("\\n", " ");
    }
  }
}
'@
} catch {
  Remove-Item $dll -Force -ErrorAction SilentlyContinue # interop corrompido: refaz na próxima abertura
  throw
}
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()
while ($null -ne ($id = [Console]::In.ReadLine())) {
  [Console]::Out.WriteLine("$id " + [ToVoiceField]::Read(${MAX_CHARS}))
  [Console]::Out.Flush()
}
`

export interface FieldSnapshot {
  window: string // janela em primeiro plano: trocou, a observação acaba
  text: string
}

/** Leitor do campo em foco. Sem resposta a tempo devolve null, e nada é aprendido. */
export class FieldReader {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private nextId = 1
  private waiting = new Map<number, (line: string | null) => void>()
  private failed = false

  private readonly dir: string

  constructor(dir: string) {
    this.dir = dir
  }

  private start(): void {
    if (this.child || this.failed) return
    try {
      mkdirSync(this.dir, { recursive: true })
    } catch {
      /* o PowerShell reporta */
    }
    const child = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-MTA', '-Command', SCRIPT], {
      windowsHide: true,
      env: { ...process.env, TOVOICE_UIA_DIR: this.dir }
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (data: string) => this.onData(data))
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (data: string) => console.warn('[field]', data.trim()))
    const gone = (): void => {
      if (this.child === child) this.child = null
      for (const resolve of this.waiting.values()) resolve(null)
      this.waiting.clear()
    }
    child.on('error', () => {
      this.failed = true // sem PowerShell: o recurso fica desligado nesta execução
      gone()
    })
    child.on('exit', (code) => {
      // falha ao montar o interop não melhora tentando de novo
      if (code !== 0 && code !== null) this.failed = true
      gone()
    })
    child.stdin.on('error', gone)
    this.child = child
  }

  /** Abre o processo antes do primeiro ditado: montar o interop leva alguns segundos. */
  warm(): void {
    this.start()
  }

  private onData(data: string): void {
    this.buffer += data
    let end: number
    while ((end = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, end).trim()
      this.buffer = this.buffer.slice(end + 1)
      const match = /^(\d+) (.*)$/.exec(line)
      if (!match) continue // READY e ruído
      const id = Number(match[1])
      this.waiting.get(id)?.(match[2])
      this.waiting.delete(id)
    }
  }

  async read(): Promise<FieldSnapshot | null> {
    this.start()
    const child = this.child
    if (!child) return null
    const id = this.nextId++
    const line = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id) // resposta atrasada é descartada pelo id
        resolve(null)
      }, REPLY_TIMEOUT_MS)
      this.waiting.set(id, (l) => {
        clearTimeout(timer)
        resolve(l)
      })
      child.stdin.write(`${id}\n`)
    })
    const match = line === null ? null : /^T (-?\d+) ?(.*)$/.exec(line)
    if (!match) return null
    return { window: match[1], text: Buffer.from(match[2], 'base64').toString('utf8') }
  }

  stop(): void {
    this.child?.kill()
    this.child = null
  }
}
