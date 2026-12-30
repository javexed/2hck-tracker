// An event as a calendar file (RFC 5545), for the invitation email and "Add to my calendar".
import { withoutTags } from 'shared'
const TZ = 'America/Toronto'
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1')
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const localDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ }).replace(/-/g, '')
const dayAfter = (ymd: string) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + 1)).toISOString().slice(0, 10).replace(/-/g, '')
/** Descriptions may be HTML (from ScoutsTracker): a calendar wants plain text. */
export const plain = (html: string) =>
  // &amp; is read last, so that "&amp;lt;" stays the text "&lt;" and is not read twice.
  withoutTags(html.replace(/<\s*(br|\/p|\/li|\/h\d|\/tr)\s*\/?>/gi, '\n')).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim()
// Lines are at most 75 octets; longer ones continue on a line that starts with a space.
function fold(line: string) {
  const out: string[] = []
  let cur = ''
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > (out.length ? 74 : 75)) { out.push(cur); cur = '' }
    cur += ch
  }
  out.push(cur)
  return out.join('\r\n ')
}

export interface IcsEvent { id: number; title: string; starts_at: Date; ends_at: Date | null; all_day: boolean; location: string; description: string; status: string; updated_at: Date }

const vevent = (e: IcsEvent, host: string, url: string): string[] => {
  const times = e.all_day
    ? [`DTSTART;VALUE=DATE:${localDay(e.starts_at)}`, `DTEND;VALUE=DATE:${dayAfter(localDay(e.ends_at ?? e.starts_at))}`]
    : [`DTSTART:${utc(e.starts_at)}`, `DTEND:${utc(e.ends_at ?? new Date(e.starts_at.getTime() + 3600_000))}`]
  const text = [plain(e.description), url].filter(Boolean).join('\n\n')
  return [
    'BEGIN:VEVENT',
    `UID:event-${e.id}@${host || 'tracker'}`, `DTSTAMP:${utc(new Date())}`, `SEQUENCE:${Math.floor(e.updated_at.getTime() / 1000)}`,
    ...times, `SUMMARY:${esc(e.title)}`, ...(e.location ? [`LOCATION:${esc(e.location)}`] : []), ...(text ? [`DESCRIPTION:${esc(text)}`] : []),
    ...(url ? [`URL:${url}`] : []), `STATUS:${e.status === 'cancelled' ? 'CANCELLED' : e.status === 'tentative' ? 'TENTATIVE' : 'CONFIRMED'}`,
    'END:VEVENT',
  ]
}
const calendar = (lines: string[], name?: string) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//2hck-tracker//EN', 'METHOD:PUBLISH', ...(name ? [`X-WR-CALNAME:${esc(name)}`] : []), ...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'

export const eventIcs = (e: IcsEvent, host: string, url: string): string => calendar(vevent(e, host, url))
/** Many events as one calendar file. Each keeps the same identity as its own file, so importing again updates and does not double. */
export const calendarIcs = (events: IcsEvent[], host: string, urlOf: (id: number) => string, name: string): string => calendar(events.flatMap((e) => vevent(e, host, urlOf(e.id))), name)
export const icsName = (title: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'event'}.ics`
