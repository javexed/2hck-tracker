// Conversations between a family and the Scouter team. Anyone signed in can
// write to the team; every leader with "messages" sees every conversation and
// may answer, so no adult writes to a youth one-to-one, and a scout's parents
// see what the scout wrote and what was answered.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely, Selectable } from 'kysely'
import { Problem, ReplyInput, ThreadDetail, ThreadInput, ThreadSummary, type Me } from 'shared'
import type { Database, ThreadTable } from '../db.js'
import { audit, ownMemberIds, sendsMessages } from '../rules.js'
import { switchedOn } from '../sender.js'

/** The conversations someone may see: all for the team, otherwise their own and their youth's. */
export async function threadsFor(db: Kysely<Database>, me: Me) {
  let q = db.selectFrom('thread').selectAll().orderBy('updated_at', 'desc').limit(300)
  if (!sendsMessages(me)) {
    const own = [...(await ownMemberIds(db, me))]
    q = q.where((eb) => eb.or([eb('started_by_email', '=', me.email), ...(own.length ? [eb('member_id', 'in', own)] : [])]))
  }
  return q.execute()
}

/** The emails a new line in a conversation causes: to the team when a family wrote, to the family when the team did. Written to the test centre in test mode; really sent when IT has switched email on; otherwise nothing. */
export async function notify(db: Kysely<Database>, mode: 'off' | 'test', t: Selectable<ThreadTable>, line: { fromTeam: boolean; author: string; authorEmail: string; body: string }) {
  const status = mode === 'test' ? ('test' as const) : (await switchedOn(db, mode)).email ? ('queued' as const) : null
  if (!status) return
  let to: string[]
  if (line.fromTeam) {
    const parents = t.member_id ? (await db.selectFrom('member_viewer').select('email').where('member_id', '=', t.member_id).execute()).map((r) => r.email) : []
    to = [...new Set([t.started_by_email, ...parents])]
  } else {
    to = (await db.selectFrom('person').innerJoin('permission', 'permission.person_id', 'person.id').select('person.email')
      .where('permission.permission', '=', 'messages').where('person.role', '=', 'leader').where('person.active', '=', true).where('person.email', 'not like', '%@test.invalid').execute()).map((r) => r.email)
  }
  to = to.filter((e) => e !== line.authorEmail && !e.endsWith('@test.invalid'))
  if (!to.length) return
  const subject = line.fromTeam ? `Re: ${t.subject}` : `[Scouter team inbox] ${t.subject}`
  const body = line.fromTeam
    ? `${line.body}\n\n—\n${line.author}, for the Scouter team\nReply to this email, or answer in the tracker.`
    : `${line.author} wrote to the Scouter team:\n\n${line.body}\n\n—\nAnswer in the tracker's Inbox, or reply to this email.`
  await db.insertInto('wire').values(to.map((email) => ({ status, direction: 'out' as const, channel: 'email' as const, email, subject, body, thread_id: t.id }))).execute()
}

export function inboxRoutes(db: Kysely<Database>, mode: 'off' | 'test' = 'off', kick: () => void = () => {}): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const gone = { error: 'no such conversation' }

    const counts = async (ids: number[]) => new Map(ids.length
      ? (await db.selectFrom('thread_message').select(['thread_id']).select((eb) => eb.fn.countAll<string>().as('n')).where('thread_id', 'in', ids).groupBy('thread_id').execute()).map((r) => [r.thread_id, Number(r.n)])
      : [])
    const summary = (t: Selectable<ThreadTable>, n: number) => ({ id: t.id, subject: t.subject, from: t.started_by_name, status: t.status, updatedAt: t.updated_at.toISOString(), count: n })
    async function detail(me: Me, t: Selectable<ThreadTable>) {
      const messages = await db.selectFrom('thread_message').selectAll().where('thread_id', '=', t.id).orderBy('at').orderBy('id').execute()
      return { ...summary(t, messages.length), team: sendsMessages(me), messages: messages.map((m) => ({ fromTeam: m.from_team, author: m.author, body: m.body, at: m.at.toISOString() })) }
    }
    const visible = async (me: Me, id: number) => (await threadsFor(db, me)).find((t) => t.id === id)

    app.get('/api/threads', { schema: { response: { 200: Type.Array(ThreadSummary) } } }, async (req) => {
      const list = await threadsFor(db, req.me!)
      const n = await counts(list.map((t) => t.id))
      return list.map((t) => summary(t, n.get(t.id) ?? 0))
    })

    app.post('/api/threads', { schema: { body: ThreadInput, response: { 201: ThreadDetail } } }, async (req, reply) => {
      const me = req.me!
      const self = me.role === 'youth' ? await db.selectFrom('person').select('member_id').where('id', '=', me.id).executeTakeFirst() : undefined
      const t = await db.transaction().execute(async (tx) => {
        const row = await tx.insertInto('thread').values({ subject: req.body.subject.trim(), started_by: me.id, started_by_name: me.name, started_by_email: me.email, member_id: self?.member_id ?? null }).returningAll().executeTakeFirstOrThrow()
        await tx.insertInto('thread_message').values({ thread_id: row.id, from_team: false, person_id: me.id, author: me.name, body: req.body.body.trim() }).execute()
        return row
      })
      await audit(db, me, 'wrote to the team', { thread: t.id })
      await notify(db, mode, t, { fromTeam: false, author: me.name, authorEmail: me.email, body: req.body.body.trim() })
      kick()
      return reply.code(201).send(await detail(me, t))
    })

    app.get('/api/threads/:id', { schema: { params: Id, response: { 200: ThreadDetail, 404: Problem } } }, async (req, reply) => {
      const t = await visible(req.me!, req.params.id)
      return t ? detail(req.me!, t) : reply.code(404).send(gone)
    })

    app.post('/api/threads/:id/replies', { schema: { params: Id, body: ReplyInput, response: { 200: ThreadDetail, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const t = await visible(me, req.params.id)
      if (!t) return reply.code(404).send(gone)
      // The team answers as the team, unless it is a leader's own conversation.
      const fromTeam = sendsMessages(me) && t.started_by_email !== me.email
      await db.insertInto('thread_message').values({ thread_id: t.id, from_team: fromTeam, person_id: me.id, author: me.name, body: req.body.body.trim() }).execute()
      const status = fromTeam ? ('answered' as const) : ('waiting' as const)
      const now = await db.updateTable('thread').set({ status, updated_at: new Date() }).where('id', '=', t.id).returningAll().executeTakeFirstOrThrow()
      await audit(db, me, fromTeam ? 'answered a family' : 'wrote to the team', { thread: t.id })
      await notify(db, mode, now, { fromTeam, author: me.name, authorEmail: me.email, body: req.body.body.trim() })
      kick()
      return detail(me, now)
    })

    app.post('/api/threads/:id/close', { schema: { params: Id, response: { 200: ThreadDetail, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!sendsMessages(me)) return reply.code(403).send({ error: 'not allowed' })
      const t = await visible(me, req.params.id)
      if (!t) return reply.code(404).send(gone)
      const now = await db.updateTable('thread').set({ status: 'closed', updated_at: new Date() }).where('id', '=', t.id).returningAll().executeTakeFirstOrThrow()
      return detail(me, now)
    })
  }
}
