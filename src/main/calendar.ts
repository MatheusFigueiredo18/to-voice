import ICAL from 'ical.js'
import type { CalendarEvent } from '../shared/types'

const DAY_MS = 86_400_000
const MEETING_LINK = /https:\/\/(?:meet\.google\.com|[\w.-]*zoom\.us|teams\.(?:microsoft|live)\.com|[\w.-]*webex\.com)\/[^\s"'<>\\]+/i

/** Aceita o endereço secreto do Google Agenda ou o ICS publicado do Outlook. */
export function calendarUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim().replace(/^webcal:/i, 'https:'))
  } catch {
    throw new Error('Cole o endereço completo, começando com https://')
  }
  if (url.protocol !== 'https:') throw new Error('O endereço precisa começar com https://')
  return url.href
}

/** Eventos com hora marcada entre `from` e `to`, já com as repetições abertas. */
export function parseCalendar(ics: string, from: number, to: number): CalendarEvent[] {
  const root = new ICAL.Component(ICAL.parse(ics))
  for (const zone of root.getAllSubcomponents('vtimezone')) {
    const tzid = String(zone.getFirstPropertyValue('tzid'))
    if (!ICAL.TimezoneService.has(tzid)) ICAL.TimezoneService.register(new ICAL.Timezone(zone), tzid)
  }
  const all = root.getAllSubcomponents('vevent').map((v) => new ICAL.Event(v))
  const masters = all.filter((e) => !e.isRecurrenceException())
  const events: CalendarEvent[] = []
  const add = (item: ICAL.Event, start: ICAL.Time, end: ICAL.Time): void => {
    if (start.isDate || item.component.getFirstPropertyValue('status') === 'CANCELLED') return
    const startMs = start.toJSDate().getTime()
    const endMs = end.toJSDate().getTime()
    if (endMs <= from || startMs >= to) return
    const url = MEETING_LINK.exec([item.component.getFirstPropertyValue('x-google-conference'), item.location, item.description].join(' '))?.[0]
    events.push({ id: `${item.uid}/${startMs}`, title: item.summary || 'Sem título', start: startMs, end: endMs, ...(url && { url }) })
  }

  for (const event of masters) {
    try {
      if (!event.isRecurring()) {
        add(event, event.startDate, event.endDate)
        continue
      }
      for (const e of all) if (e.isRecurrenceException() && e.uid === event.uid) event.relateException(e)
      const it = event.iterator()
      let next: ICAL.Time | null
      // a exceção pode ter sido adiantada: um dia de folga depois do fim da janela
      while ((next = it.next()) && next.toJSDate().getTime() < to + DAY_MS) {
        const { item, startDate, endDate } = event.getOccurrenceDetails(next)
        add(item, startDate, endDate)
      }
    } catch (err) {
      console.warn('[calendar] evento ignorado', err) // um evento estranho não derruba a agenda
    }
  }
  return events.sort((a, b) => a.start - b.start)
}

/** Evento que está para começar e ainda não foi avisado. */
export function dueEvent(events: CalendarEvent[], now: number, minutesBefore: number, notified: Set<string>): CalendarEvent | undefined {
  return events.find((e) => !notified.has(e.id) && now >= e.start - minutesBefore * 60_000 && now < e.start + 60_000)
}
