import { keepDemo } from './demo.js'
import { makeDemoTroop } from './demotroop.js'
import { settleLinks } from './pay.js'
import { PERMISSIONS } from 'shared'
import { loadConfig } from './config.js'
import { connect, type Database } from './db.js'
import { migrate } from './migrate.js'
import { accessVerifier } from './access.js'
import { buildApp } from './app.js'
import { sealer } from './crypto.js'
import { drain } from './sender.js'
import { listenOnce } from './incoming.js'
import { messenger } from './routes/messages.js'
import { remindDue } from './reminders.js'
import { pushDue } from './push.js'
import type { Kysely } from 'kysely'

/** On an empty database, the first leader (from FIRST_LEADER_EMAIL) gets every permission. */
async function firstLeader(db: Kysely<Database>, email: string | undefined, name: string | undefined) {
  if (!email) return
  const count = await db.selectFrom('person').select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow()
  if (Number(count.n) > 0) return
  const person = await db.insertInto('person').values({ email: email.toLowerCase(), name: name ?? email, role: 'leader' }).returning('id').executeTakeFirstOrThrow()
  await db.insertInto('permission').values(PERMISSIONS.map((permission) => ({ person_id: person.id, permission }))).execute()
  await db.insertInto('audit').values({ person_id: null, action: 'first leader added', detail: JSON.stringify({ email }) }).execute()
}

const config = loadConfig()
const db = connect(config.databaseUrl)
const ran = await migrate(db)
const seal = sealer(config.dataKey)
// A public demo starts with its made-up group; anything else with its first leader.
if (config.publicDemo) await makeDemoTroop(db, seal)
else await firstLeader(db, process.env.FIRST_LEADER_EMAIL, process.env.FIRST_LEADER_NAME)
const app = await buildApp({ config, db, verify: accessVerifier(config.accessTeamDomain, config.accessAudience), sealer: seal })
if (ran.length) app.log.info({ ran }, 'migrations run')
if (config.devEmail) app.log.warn(`development: every request is treated as signed in by ${config.devEmail}`)
// In development every request is the first leader, so only this computer may ask.
await app.listen({ port: config.port, host: config.devEmail ? '127.0.0.1' : '0.0.0.0' })
// Anything still waiting (a provider was briefly unreachable, or the tracker restarted) is tried again every minute.
if (config.messaging !== 'test') setInterval(() => void drain(db, seal).catch((e) => app.log.error(e)), 60_000).unref()
// Phone notifications that waited out quiet hours go when they are due.
// Card payments: Square is asked each minute whether a started payment was made (nothing is open for Square to call).
setInterval(() => void settleLinks(db, seal).then((n) => n && app.log.info({ settled: n }, 'card payments recorded')).catch((e) => app.log.error(e)), 60_000).unref()
// The preview copy: the demo's made-up things are there from the start, and a meeting is always on.
if (config.demo) {
  void keepDemo(db).catch((e) => app.log.error(e))
  setInterval(() => void keepDemo(db).catch((e) => app.log.error(e)), 5 * 60_000).unref()
}
setInterval(() => void pushDue(db, seal, config.publicUrl).catch((e) => app.log.error(e)), 60_000).unref()
// Event reminders that have come due are sent; looked at every five minutes.
const post = messenger(db, seal, config.messaging, config.publicUrl, () => void drain(db, seal).catch((e) => app.log.error(e)))
setInterval(() => void remindDue(db, post, config.publicUrl).then((n) => n && app.log.info({ sent: n }, 'event reminders sent')).catch((e) => app.log.error(e)), 300_000).unref()
// Replies by text are fetched from the provider as they arrive; when they do not come in, or it cannot be reached, look again in a minute.
if (config.messaging !== 'test')
  void (async () => {
    for (;;) {
      const n = await listenOnce(db, seal, config.messaging).catch((e) => { app.log.error(e); return -1 })
      if (n < 0) await new Promise((r) => setTimeout(r, 60_000).unref())
    }
  })()

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    await app.close()
    await db.destroy()
    process.exit(0)
  })
