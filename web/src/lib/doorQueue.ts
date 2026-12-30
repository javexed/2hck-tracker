// Taps at the door are kept on the phone until the server has them, so signing in and out carries on
// through a patch with no signal: each tap waits here, in order, with the time it was made.
import { reactive } from 'vue'
import { ApiError, api } from '../api'

interface Tap { eventId: number; memberId: number; name: string; here: boolean; left?: boolean; at: string }
const KEY = 'tracker.doorTaps'
const read = (): Tap[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Tap[] } catch { return [] } }
/** `unreached`: the last try got no answer. A tap on its way is waiting too, and is not worth a word. */
export const door = reactive({ waiting: read(), refused: '', unreached: false })
const keep = () => localStorage.setItem(KEY, JSON.stringify(door.waiting))

let sending = false
/** Sends what is waiting, oldest first. Stops at the first one that cannot reach the server. */
export async function flush() {
  if (sending) return
  sending = true
  try {
    while (door.waiting.length) {
      const t = door.waiting[0]!
      try { await api.here(t.eventId, t.memberId, t.here, t.left, t.at) }
      catch (e) {
        // No answer at all: no signal, so it waits. An answer that says no: it will never go, so it is dropped and said.
        if (!(e instanceof ApiError)) { door.unreached = true; return }
        door.refused = `${t.name} was not saved: ${e.message}`
      }
      door.unreached = false
      door.waiting.shift(); keep()
    }
  } finally { sending = false }
}
export function tapped(t: Omit<Tap, 'at'> & { at?: string }) {
  door.refused = ''
  door.waiting.push({ ...t, at: t.at ?? new Date().toISOString() }); keep()
  void flush()
}
/** Whether a tap for this event is still waiting: what the server says about it is then out of date. */
export const waitingFor = (eventId: number) => door.waiting.some((t) => t.eventId === eventId)
if (typeof window !== 'undefined') { window.addEventListener('online', () => void flush()); setInterval(() => void flush(), 15000) }
