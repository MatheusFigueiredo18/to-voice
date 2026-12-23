const CALL_APPS: [RegExp, string][] = [
  [/^zoom/i, 'O Zoom'],
  [/teams/i, 'O Teams'],
  [/^discord/i, 'O Discord'],
  [/^slack/i, 'O Slack'],
  [/^(webex|ciscocollab)/i, 'O Webex'],
  [/^whatsapp/i, 'O WhatsApp'],
  [/^skype/i, 'O Skype'],
  // reunião pelo site: o navegador é tudo o que o Windows mostra
  [/^(chrome|msedge|firefox|brave|opera|opera_gx|vivaldi|arc|zen)$/i, 'O navegador'],
  [/^msedgewebview2$/i, 'Um aplicativo']
]
const START_POLLS = 2
const END_POLLS = 4 // microfone desligado por um instante não encerra a chamada

export function callApp(micApps: string[]): string | null {
  for (const [re, name] of CALL_APPS) if (micApps.some((a) => re.test(a))) return name
  return null
}

/** Decide, a cada consulta, se uma chamada começou ou terminou. */
export class MeetingDetector {
  private on = 0
  private off = 0
  private inCall = false

  step(app: string | null): { kind: 'started'; app: string } | { kind: 'ended' } | null {
    if (app) {
      this.off = 0
      if (this.inCall || ++this.on < START_POLLS) return null
      this.inCall = true
      return { kind: 'started', app }
    }
    this.on = 0
    if (!this.inCall || ++this.off < END_POLLS) return null
    this.inCall = false
    this.off = 0
    return { kind: 'ended' }
  }
}
