// Phone notifications (web push). The server has its own key pair, made on first use. A notification is
// queued for a sign-in's address and goes to every browser or installed app that address has switched
// notifications on in; one the push service says is gone is forgotten. What is sent is the subject and a
// first line: the message itself is read in the tracker or the email.
import type { Kysely } from 'kysely'
import webpush from 'web-push'
import type { Database } from './db.js'
import type { Sealer } from './crypto.js'
import { hourOn, wall } from './wallclock.js'

export type PushSend = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string, options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL: number }) => Promise<unknown>

export async function pushKeys(db: Kysely<Database>, sealer: Sealer) {
  const have = await db.selectFrom('push_key').selectAll().executeTakeFirst()
  if (have) return { publicKey: have.public_key, privateKey: sealer.open<string>(have.secret) }
  const made = webpush.generateVAPIDKeys()
  await db.insertInto('push_key').values({ public_key: made.publicKey, secret: sealer.seal(made.privateKey) }).onConflict((oc) => oc.doNothing()).execute()
  const now = await db.selectFrom('push_key').selectAll().executeTakeFirstOrThrow()
  return { publicKey: now.public_key, privateKey: sealer.open<string>(now.secret) }
}

/** Quiet hours are 9 p.m. to 7 a.m., Toronto time. During them: when they end. Otherwise null. */
export function quietUntil(now = new Date()): Date | null {
  const hour = Math.floor((wall(now) % 86400000) / 3600000)
  return hour >= 21 ? hourOn(now, 1, 7) : hour < 7 ? hourOn(now, 0, 7) : null
}
/** The day's digest goes at 5 p.m.: today's, or tomorrow's once that has passed. */
export function nextDigest(now = new Date()): Date {
  const hour = Math.floor((wall(now) % 86400000) / 3600000)
  return hourOn(now, hour >= 17 ? 1 : 0, 17)
}

/** Queues a notification for each address that has a device; quiet says which of them wait for the morning. */
export async function queuePush(db: Kysely<Database>, to: { email: string; quiet: boolean }[], note: { title: string; body: string; url: string }, mode: 'off' | 'test', urgent = false, now = new Date()) {
  if (!to.length) return 0
  const has = new Set((await db.selectFrom('push_subscription').select('email').distinct().where('email', 'in', to.map((t) => t.email)).execute()).map((r) => r.email))
  const until = urgent ? null : quietUntil(now)
  const rows = to.filter((t) => has.has(t.email)).map((t) => ({ email: t.email, title: note.title.slice(0, 120), body: note.body.slice(0, 200), url: note.url, not_before: t.quiet ? until : null, status: mode === 'test' ? ('test' as const) : ('queued' as const) }))
  if (rows.length) await db.insertInto('push_queue').values(rows).execute()
  return rows.length
}

let pushing = false
/** Sends what is queued and due. Returns how many notifications reached a push service. */
export async function pushDue(db: Kysely<Database>, sealer: Sealer, publicUrl: string, send: PushSend = webpush.sendNotification as PushSend, now = new Date()): Promise<number> {
  if (pushing) return 0
  pushing = true
  let done = 0
  try {
    const due = await db.selectFrom('push_queue').selectAll().where('status', '=', 'queued').where((eb) => eb.or([eb('not_before', 'is', null), eb('not_before', '<=', now)])).orderBy('id').limit(200).execute()
    if (!due.length) return 0
    const keys = await pushKeys(db, sealer)
    const vapidDetails = { subject: /^https:\/\//.test(publicUrl) ? publicUrl : 'https://tracker.invalid', ...keys }
    for (const q of due) {
      const subs = await db.selectFrom('push_subscription').selectAll().where('email', '=', q.email).execute()
      let ok = 0, error = subs.length ? '' : 'No device takes notifications for this address any more.'
      for (const s of subs) {
        try {
          await send({ endpoint: s.endpoint, keys: sealer.open<{ p256dh: string; auth: string }>(s.keys) }, JSON.stringify({ title: q.title, body: q.body, url: q.url }), { vapidDetails, TTL: 86400 })
          ok++
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode
          // The push service says this device is gone: uninstalled, or notifications switched off there.
          if (code === 404 || code === 410) await db.deleteFrom('push_subscription').where('id', '=', s.id).execute()
          error = `The push service answered ${code ?? String(e instanceof Error ? e.message : e).slice(0, 120)}.`
        }
      }
      done += ok
      await db.updateTable('push_queue').set({ status: ok ? 'sent' : 'failed', error: ok ? '' : error }).where('id', '=', q.id).execute()
    }
    // What was sent is not kept for long: it is only a pointer to the message.
    await db.deleteFrom('push_queue').where('status', '!=', 'queued').where('at', '<', new Date(now.getTime() - 14 * 86400000)).execute()
  } finally { pushing = false }
  return done
}
