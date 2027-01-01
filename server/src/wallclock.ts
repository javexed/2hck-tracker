// Times of day as the group lives them: in Toronto, whatever the clocks do.
const TZ = 'America/Toronto'
/** The Toronto clock reading of a moment, as if it were UTC. */
export const wall = (d: Date) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map((x) => [x.type, Number(x.value)])); return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) }
/** The moment a Toronto clock reading happens, found near another moment. */
const fromWall = (target: number, near: Date) => { const guess = target - (wall(near) - near.getTime()); return new Date(target - (wall(new Date(guess)) - guess)) }
/** A calendar day ("2027-03-14") at an hour on Toronto's clock: its start by default. */
export const dayAt = (day: string, hour = 0, minute = 0, second = 0) => { const t = Date.parse(`${day}T00:00:00Z`) + hour * 3600000 + minute * 60000 + second * 1000; return fromWall(t, new Date(t + 5 * 3600000)) }
/** The last second of a calendar day in Toronto. */
export const endOfDay = (day: string) => dayAt(day, 23, 59, 59)
/** The same time of day, a number of days later (or earlier). */
export const daysLater = (d: Date, days: number) => fromWall(wall(d) + days * 86400000, d)
/** That hour on the day a number of days from this moment's day. */
export const hourOn = (d: Date, days: number, hour: number) => fromWall(Math.floor(wall(d) / 86400000) * 86400000 + days * 86400000 + hour * 3600000, d)
