import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'

const REPLY_TIMEOUT_MS = 1500

// Core Audio só existe em COM; o processo fica aberto porque compilar o Add-Type leva segundos.
// Quando o stdin fecha (o To Voice saiu ou caiu), o laço acaba e o som volta sozinho.
const SCRIPT = `
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IVolume {
  int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j(); int k();
  [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, IntPtr context);
  [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}
[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISession {
  [PreserveSig] int GetState(out int state);
  int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j(); int k();
  [PreserveSig] int GetProcessId(out uint id);
}
[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessions {
  [PreserveSig] int GetCount(out int count);
  [PreserveSig] int GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
}
[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IManager {
  int a(); int b();
  [PreserveSig] int GetSessionEnumerator(out ISessions sessions);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice {
  [PreserveSig] int Activate(ref Guid id, int context, IntPtr args, [MarshalAs(UnmanagedType.IUnknown)] out object result);
}
[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevices {
  [PreserveSig] int GetCount(out int count);
  [PreserveSig] int Item(int index, out IDevice device);
}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IDevices devices);
  [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice device);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
public static class ToVoiceAudio {
  static IVolume muted; // a saída que NÓS silenciamos; a que já estava muda fica como estava
  static object Get(IDevice device, Type type) {
    object result; var id = type.GUID;
    return device.Activate(ref id, 23, IntPtr.Zero, out result) == 0 ? result : null;
  }
  public static void Mute() {
    if (muted != null) return;
    IDevice device; bool already;
    if (((IEnumerator)new Enumerator()).GetDefaultAudioEndpoint(0, 0, out device) != 0) return;
    var volume = Get(device, typeof(IVolume)) as IVolume;
    if (volume == null || volume.GetMute(out already) != 0 || already) return;
    if (volume.SetMute(true, IntPtr.Zero) == 0) muted = volume;
  }
  public static void Restore() {
    if (muted == null) return;
    try { muted.SetMute(false, IntPtr.Zero); } finally { muted = null; }
  }
  public static string Mics() {
    var names = new HashSet<string>();
    IDevices devices; int count;
    if (((IEnumerator)new Enumerator()).EnumAudioEndpoints(1, 1, out devices) != 0) return "";
    devices.GetCount(out count);
    for (int i = 0; i < count; i++) {
      IDevice device; ISessions sessions; int total;
      if (devices.Item(i, out device) != 0) continue;
      var manager = Get(device, typeof(IManager)) as IManager;
      if (manager == null || manager.GetSessionEnumerator(out sessions) != 0) continue;
      sessions.GetCount(out total);
      for (int s = 0; s < total; s++) {
        object raw; int state; uint id;
        if (sessions.GetSession(s, out raw) != 0) continue;
        var session = raw as ISession;
        if (session == null || session.GetState(out state) != 0 || state != 1) continue;
        session.GetProcessId(out id);
        try { names.Add(Process.GetProcessById((int)id).ProcessName); } catch {}
      }
    }
    return string.Join("|", names);
  }
}
'@
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
try {
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    try {
      if ($line -eq 'mute') { [ToVoiceAudio]::Mute() }
      elseif ($line -eq 'restore') { [ToVoiceAudio]::Restore() }
      else { [Console]::Out.WriteLine('M ' + [ToVoiceAudio]::Mics()); [Console]::Out.Flush() }
    } catch { [Console]::Error.WriteLine($_.Exception.Message) }
  }
} finally { [ToVoiceAudio]::Restore() }
`

/** Silencia o computador durante o ditado e diz quais programas estão usando o microfone. */
export class AudioHelper {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private waiting: ((names: string[] | null) => void) | null = null

  start(): void {
    if (this.child) return
    const child = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true })
    const gone = (): void => {
      if (this.child === child) this.child = null
      this.waiting?.(null)
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (data: string) => {
      this.buffer += data
      const lines = this.buffer.split(/\r?\n/)
      this.buffer = lines.pop() ?? ''
      for (const line of lines) if (line.startsWith('M ')) this.waiting?.(line.slice(2).split('|').filter(Boolean))
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (data: string) => console.warn('[audio]', data.trim()))
    child.on('error', gone)
    child.on('exit', gone)
    child.stdin.on('error', gone)
    this.child = child
  }

  mute(): void {
    this.start()
    this.child?.stdin.write('mute\n')
  }

  restore(): void {
    this.child?.stdin.write('restore\n')
  }

  /** null = sem resposta a tempo; quem chama não conclui nada. */
  micApps(): Promise<string[] | null> {
    this.start()
    return new Promise((resolve) => {
      const done = (names: string[] | null): void => {
        clearTimeout(timer)
        this.waiting = null
        resolve(names)
      }
      const timer = setTimeout(() => done(null), REPLY_TIMEOUT_MS)
      this.waiting = done
      this.child?.stdin.write('mics\n')
    })
  }

  /** Fecha o stdin em vez de matar: é o que devolve o som. */
  stop(): void {
    this.child?.stdin.end()
    this.child = null
  }
}
