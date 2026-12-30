/** A day as people read it here: 14 Mar 2026. */
export const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-CA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Toronto' }) : ''

/** Today in Toronto, as YYYY-MM-DD. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date())

const TZ = 'America/Toronto'
/** When an event happens, as people read it: Sat 14 Mar, 9:30 a.m. – Sun 15 Mar, 2 p.m. */
export function when(startsAt: string, endsAt: string | null, allDay: boolean) {
  const d = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ })
  const t = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: TZ })
  const sameDay = endsAt && d(startsAt) === d(endsAt)
  if (allDay) return endsAt && !sameDay ? `${d(startsAt)} – ${d(endsAt)}` : d(startsAt)
  if (!endsAt) return `${d(startsAt)}, ${t(startsAt)}`
  return sameDay ? `${d(startsAt)}, ${t(startsAt)} – ${t(endsAt)}` : `${d(startsAt)}, ${t(startsAt)} – ${d(endsAt)}, ${t(endsAt)}`
}
/** The month heading an event falls under: March 2026. */
export const month = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: TZ })
export const money = (cents: number) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100))

const pad = (n: number) => String(n).padStart(2, '0')
/** An ISO time as the value of a datetime-local or date input, in this device's time. */
export function toLocalInput(iso: string | null, dateOnly = false) {
  if (!iso) return ''
  const d = new Date(iso)
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return dateOnly ? date : `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Cents as dollars: 80, 12.50, -5. */
export const dollars = (cents: number) => `${cents < 0 ? '−' : ''}$${money(Math.abs(cents))}`
/** "12.5" typed into a box, as cents; NaN when it is not a number. */
export const toCents = (typed: string | number) => (String(typed).trim() === '' ? NaN : Math.round(Number(typed) * 100))

/** The Toronto day an instant falls on, as YYYY-MM-DD. */
export const dayKey = (iso: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso))
/** The day after a YYYY-MM-DD day. */
export function nextDay(key: string) {
  const d = new Date(`${key}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}
/** The time of day an event starts, short: 7 p.m., 9:30 a.m. */
export const startTime = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).replace(':00', '')
