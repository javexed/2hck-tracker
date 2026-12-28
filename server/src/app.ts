import Fastify, { type FastifyRequest } from 'fastify'
import fastifyStatic from '@fastify/static'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { Kysely } from 'kysely'
import { approves, GROUP_SECTION, Health, Me, Personas, Problem, staff } from 'shared'
import type { Config } from './config.js'
import { reachable, type Database } from './db.js'
import type { Verifier } from './access.js'
import type { Sealer } from './crypto.js'
import { rosterRoutes } from './routes/roster.js'
import { badgeRoutes } from './routes/badges.js'
import { progressRoutes } from './routes/progress.js'
import { signoffRoutes } from './routes/signoff.js'
import { eventRoutes } from './routes/events.js'
import { campRoutes } from './routes/camp.js'
import { proposalRoutes } from './routes/proposals.js'
import { feeRoutes } from './routes/fees.js'
import { formRoutes } from './routes/forms.js'
import { consentRoutes } from './routes/consent.js'
import { messageRoutes } from './routes/messages.js'
import { inboxRoutes } from './routes/inbox.js'
import { testCentreRoutes } from './routes/testcentre.js'
import { homeRoutes } from './routes/home.js'
import { peopleRoutes } from './routes/people.js'
import { reportRoutes } from './routes/reports.js'
import { documentRoutes } from './routes/documents.js'
import { inventoryRoutes } from './routes/inventory.js'
import { fileRoutes } from './routes/files.js'
import { memberExtraRoutes } from './routes/memberextras.js'
import { qualificationRoutes } from './routes/qualifications.js'
import { groupRoutes } from './routes/group.js'
import { itRoutes } from './routes/it.js'
import { drain, type Fetch } from './sender.js'
import { recordRoutes } from './routes/record.js'
import { recordsRoutes } from './routes/records.js'
import { audit, familySections, has, ownMemberIds, placeIn, seesLeaderEvents } from './rules.js'
import { mayViewAs, personas, resolvePersona } from './viewas.js'

declare module 'fastify' {
  interface FastifyInstance {
    /** The sender's latest run. */
    sending: Promise<number>
  }
  interface FastifyRequest {
    me: Me | null
    /** Who actually signed in, when seeing the pages as a stand-in. */
    realMe: Me | null
  }
}

export interface Deps {
  config: Config
  db: Kysely<Database>
  verify: Verifier
  sealer: Sealer
  /** How the providers are reached; tests put their own here. */
  fetch?: Fetch
}

/** The signed-in address: from Cloudflare Access, or the development stand-in. */
async function emailOf(req: FastifyRequest, deps: Deps): Promise<string | null> {
  if (deps.config.devEmail) return deps.config.devEmail
  const token = req.headers['cf-access-jwt-assertion']
  if (typeof token !== 'string' || !token) return null
  return deps.verify(token).catch(() => null)
}

export async function lookUp(db: Kysely<Database>, email: string): Promise<Me | null> {
  // Someone may sign in with more than one address: each is the same person, known by their main address.
  const person = await db.selectFrom('person').select(['id', 'email', 'name', 'role']).where('active', '=', true)
    .where((eb) => eb.or([eb('email', '=', email), eb('id', 'in', eb.selectFrom('person_alias').select('person_id').where('person_alias.email', '=', email))]))
    .orderBy((eb) => eb.case().when('email', '=', email).then(0).else(1).end()).executeTakeFirst()
  if (!person) return null
  const permissions = (await db.selectFrom('permission').select('permission').where('person_id', '=', person.id).execute()).map((p) => p.permission)
  return { ...person, permissions }
}

export async function buildApp(deps: Deps) {
  const app = Fastify({ logger: process.env.NODE_ENV === 'test' ? false : true }).withTypeProvider<TypeBoxTypeProvider>()
  app.decorateRequest('me', null)
  app.decorateRequest('realMe', null)

  // A failure inside the server is logged in full; the browser gets no internals.
  app.setErrorHandler((error: { statusCode?: number; message?: string }, req, reply) => {
    const status = error.statusCode ?? 500
    if (status >= 500) {
      req.log.error(error)
      return reply.code(500).send({ error: 'something went wrong' })
    }
    return reply.code(status).send({ error: error.message ?? 'bad request' })
  })

  // Everything under /api/ but the health check needs a sign-in, and a person on the troop's list.
  // No other site may show the tracker in a frame (the studio is served under this site's own address).
  // The pages load only their own files, and talk only to this server.
  const CSP = ["default-src 'self'", "img-src 'self' data: blob: https://tile.openstreetmap.org", "style-src 'self' 'unsafe-inline'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"].join('; ')
  app.addHook('onSend', async (_req, reply) => {
    void reply.header('content-security-policy', CSP)
    void reply.header('x-content-type-options', 'nosniff')
    void reply.header('referrer-policy', 'same-origin')
    void reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()')
    void reply.header('strict-transport-security', 'max-age=31536000')
  })

  // A change must come from the tracker's own pages: a request another site made a browser send is refused.
  const ownHosts = new Set([deps.config.publicUrl.replace(/^https?:\/\//, '')].filter(Boolean))
  // What a request is for is read from the route it matched, never from the address as typed: the router decodes
  // the address first (%61 is "a", %35 is "5") and reads "5.0" as 5, so a check on the typed address could be walked around.
  const routed = (req: FastifyRequest) => req.routeOptions?.url ?? ''
  const record = (req: FastifyRequest): { kind: string; id: number } | null => {
    const m = /^\/api\/(members|events|patrols|proposals|lists)\/:id(?:\/|$)/.exec(routed(req))
    return m ? { kind: m[1]!, id: Number((req.params as { id?: string }).id) } : null
  }

  app.addHook('onRequest', async (req, reply) => {
    if (!routed(req).startsWith('/api/') || req.method === 'GET' || req.method === 'HEAD') return
    const origin = req.headers.origin
    const site = req.headers['sec-fetch-site']
    const foreign = typeof origin === 'string' && origin !== 'null'
      ? (() => { try { const host = new URL(origin).host; return host !== req.headers.host && !ownHosts.has(host) } catch { return true } })()
      : origin === 'null' || site === 'cross-site'
    if (foreign) return reply.code(403).send({ error: 'This request did not come from the tracker.' })
  })

  app.addHook('onRequest', async (req, reply) => {
    if (!routed(req).startsWith('/api/') || routed(req) === '/api/health') return
    const email = await emailOf(req, deps)
    if (!email) return reply.code(401).send({ error: 'not signed in' })
    req.me = await lookUp(deps.db, email)
    if (!req.me) return reply.code(403).send({ error: `${email} is not on the list` })
    req.realMe = req.me
    const key = req.headers['x-view-as']
    if (typeof key === 'string' && key && mayViewAs(req.me, deps.config.viewAs)) {
      const persona = await resolvePersona(deps.db, key)
      if (persona) {
        // Look-only, except trying out messages while they go nowhere but the test centre.
        const tryingMessages = deps.config.messaging === 'test' && /^\/api\/(threads(\/\d+\/(replies|close))?|messages(\/preview)?)$/.test(req.url.split('?')[0]!)
        if (deps.config.viewAsReadOnly && req.method !== 'GET' && !tryingMessages) return reply.code(403).send({ error: 'You are viewing as someone else here: looking only. Switch back to yourself to change things.' })
        // Who may sign in, what each may do, and the IT settings are never changed as a stand-in, whatever the stand-in holds.
        if (req.method !== 'GET' && /^\/api\/(people|it)(\/|$)|^\/api\/members\/:id\/access(\/|$)/.test(routed(req))) return reply.code(403).send({ error: 'Switch back to yourself to change who has access or the IT settings.' })
        // A stand-in's look at one person's record is kept against the person really signed in.
        if (req.method === 'GET' && /^\/api\/members\/:id(\/|$)/.test(routed(req))) await audit(deps.db, req.realMe, 'looked as a stand-in', { as: key, standIn: persona.id, path: req.url.split('?')[0] })
        // Changes made as a stand-in are recorded against the person really signed in, too.
        if (req.method !== 'GET') await audit(deps.db, req.realMe, 'acted as a stand-in', { as: key, standIn: persona.id, method: req.method, path: req.url.split('?')[0] })
        req.me = persona
      }
    }
    req.me = await placeIn(deps.db, req.me, req.headers['x-section'])
  })

  // A leaders-only event does not exist for families, whatever is asked about it.
  app.addHook('onRequest', async (req, reply) => {
    const r = record(req)
    if (r?.kind !== 'events' || !req.me || seesLeaderEvents(req.me)) return
    if (!Number.isInteger(r.id)) return reply.code(400).send({ error: 'not a record number' })
    const e = await deps.db.selectFrom('event').select('leaders_only').where('id', '=', r.id).executeTakeFirst()
    if (e?.leaders_only) return reply.code(404).send({ error: 'no such event' })
  })

  // Another section's member, event, small group, suggestion or list does not exist for someone who is not in it,
  // whatever address is asked for. Those who see every section pass; families keep their own rules for members.
  // One of the person's other sections: the answer is given as that section, and the page is told to follow it there.
  app.addHook('onRequest', async (req, reply) => {
    const r = record(req)
    const me = req.me
    if (!r || !me) return
    if (!Number.isInteger(r.id)) return reply.code(400).send({ error: 'not a record number' })
    const all = has(me, 'administer') || approves(me.role)
    const mine = (me.sections ?? []).map((s) => s.id)
    if (!mine.length) return
    const { kind, id } = r
    const gone = () => reply.code(404).send({ error: 'not found' })
    // The sections the record is in, the one it is mostly in first; null when it is not there, or is for all.
    let where: number[] | null = null
    if (kind === 'members') {
      if (!staff(me.role)) return
      const there = await deps.db.selectFrom('member').select('section_id').where('id', '=', id).executeTakeFirst()
      if (there) {
        const stays = await deps.db.selectFrom('member_section').select('section_id').where('member_id', '=', id).where('status', '=', 'active').execute()
        where = [...new Set([there.section_id, ...stays.map((s) => s.section_id)])]
        // A Scouter's own youth in another section is theirs to see as a parent.
        if (!all && !where.some((x) => mine.includes(x)) && (await ownMemberIds(deps.db, me)).has(id)) return
      }
    } else if (kind === 'events') {
      const e = await deps.db.selectFrom('event').select(['section_id', 'sections']).where('id', '=', id).executeTakeFirst()
      // An event of no section (the Group's, or from outside) is for all.
      if (e?.sections.length) {
        where = e.section_id && e.sections.includes(e.section_id) ? [e.section_id, ...e.sections.filter((x) => x !== e.section_id)] : e.sections
        if (!all && !where.some((x) => mine.includes(x)) && staff(me.role) && (await familySections(deps.db, me)).some((x) => where!.includes(x))) return
      }
    } else {
      const table = kind === 'patrols' ? 'patrol' : kind === 'proposals' ? 'event_proposal' : 'member_list'
      const row = await deps.db.selectFrom(table).select('section_id').where('id', '=', id).executeTakeFirst()
      if (row) where = [row.section_id]
    }
    if (!where) return
    if (!all && !where.some((x) => mine.includes(x))) return gone()
    // Looking at the whole Group, a record of any section is shown without leaving that view.
    if (req.method !== 'GET' || !staff(me.role) || where.includes(me.section!) || (all && me.section === GROUP_SECTION)) return
    const to = where.find((x) => mine.includes(x))
    if (to === undefined) return
    req.me = { ...me, section: to }
    void reply.header('x-section', String(to))
  })

  app.get('/api/health', { schema: { response: { 200: Health } } }, async () => ({ ok: true, database: await reachable(deps.db) }))

  await app.register(rosterRoutes(deps.db, deps.sealer))
  await app.register(badgeRoutes(deps.db))
  await app.register(progressRoutes(deps.db))
  await app.register(signoffRoutes(deps.db))
  await app.register(eventRoutes(deps.db, deps.config.publicUrl))
  await app.register(campRoutes(deps.db))
  await app.register(proposalRoutes(deps.db))
  await app.register(feeRoutes(deps.db))
  await app.register(consentRoutes(deps.db, deps.sealer))
  // Really sent only once IT has set up and switched on a provider (Twilio, SendGrid); until then deliveries are held.
  // After anything is queued the sender is started; the last run is kept so a test can wait for it.
  const kick = () => { app.sending = drain(deps.db, deps.sealer, deps.fetch).catch((e) => { app.log.error(e); return 0 }) }
  app.decorate('sending', Promise.resolve(0))
  await app.register(formRoutes(deps.db, deps.config.messaging, deps.config.publicUrl, kick))
  await app.register(messageRoutes(deps.db, deps.sealer, deps.config.messaging, deps.config.publicUrl, kick))
  await app.register(inboxRoutes(deps.db, deps.config.messaging, kick))
  await app.register(groupRoutes(deps.db, deps.config.messaging, deps.config.publicUrl, kick))
  await app.register(itRoutes(deps.db, deps.sealer, deps.config.messaging, deps.fetch, kick))
  if (deps.config.messaging === 'test') await app.register(testCentreRoutes(deps.db, deps.sealer))
  await app.register(homeRoutes(deps.db))
  await app.register(peopleRoutes(deps.db))
  await app.register(reportRoutes(deps.db, deps.sealer, deps.config.webDir, deps.fetch))
  await app.register(documentRoutes(deps.db, deps.config.webDir, deps.fetch))
  await app.register(inventoryRoutes(deps.db))
  await app.register(fileRoutes(deps.db))
  await app.register(memberExtraRoutes(deps.db, deps.sealer))
  await app.register(qualificationRoutes(deps.db))
  await app.register(recordRoutes(deps.db))
  await app.register(recordsRoutes(deps.db))

  app.get('/api/me', { schema: { response: { 200: Me, 401: Problem, 403: Problem } } }, async (req) => req.me!)

  // Not offered (404) unless seeing the pages as a stand-in is on and the real person may.
  app.get('/api/view-as', { schema: { response: { 200: Personas, 404: Problem } } }, async (req, reply) => {
    if (!mayViewAs(req.realMe, deps.config.viewAs)) return reply.code(404).send({ error: 'not found' })
    const current = req.me!.id === req.realMe!.id ? null : String(req.headers['x-view-as'])
    return { current, realName: req.realMe!.name, personas: await personas(deps.db, req.realMe!.id) }
  })

  if (deps.config.webDir) {
    // The page itself is always asked for again, so an update is seen at once; its files have names that change.
    await app.register(fastifyStatic, {
      root: deps.config.webDir, wildcard: false,
      setHeaders: (res, path) => { if (path.endsWith('index.html')) void res.header('cache-control', 'no-cache') },
    })
  }
  // Unknown API paths are a 404; any other path is a page of the Vue app.
  app.setNotFoundHandler((req, reply) => {
    // A file that is gone (an older version's) is a 404, not the page.
    if (req.url.startsWith('/api/') || req.url.startsWith('/assets/') || !deps.config.webDir) return reply.code(404).send({ error: 'not found' })
    return reply.sendFile('index.html')
  })

  return app
}
