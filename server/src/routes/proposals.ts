// Events suggested by scouts. A scout fills in the plan; it is seen by them
// and by leaders only. A leader who runs the calendar approves it (it becomes
// an event, youth-led, with its timetable and kit list), sends it back with a
// note, or declines it.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely, Selectable } from 'kysely'
import { Problem, Proposal, ProposalDecision, ProposalInput, type Me } from 'shared'
import type { Database, EventProposalTable } from '../db.js'
import { audit, schedules, sectionOf } from '../rules.js'

// A youth of a section that takes suggestions (not Beavers or Cubs).
const proposes = (me: Me) => me.role === 'youth' && !!me.sections?.find((s) => s.id === me.section)?.youthSuggest
const seesAll = (me: Me) => me.role === 'leader' || schedules(me)
const sees = (me: Me, p: { by_person: number | null }) => seesAll(me) || p.by_person === me.id

/** What the home page shows: a scout's own that still matter, and for a deciding leader those waiting. */
export async function proposalsFor(db: Kysely<Database>, me: Me) {
  const decides = schedules(me)
  if (!decides && !proposes(me)) return []
  let q = db.selectFrom('event_proposal').select(['id', 'title', 'starts_at', 'by_name', 'status', 'note', 'event_id']).orderBy('created_at')
  q = decides ? q.where('status', '=', 'waiting').where('section_id', '=', sectionOf(me))
    : q.where('by_person', '=', me.id).where((eb) => eb.or([eb('status', 'in', ['waiting', 'returned']), eb('updated_at', '>', new Date(Date.now() - 21 * 86400_000))]))
  return (await q.limit(20).execute()).map((p) => ({ id: p.id, title: p.title, startsAt: p.starts_at.toISOString(), by: p.by_name, status: p.status, note: p.note, eventId: p.event_id, toDecide: decides }))
}

export function proposalRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })

    async function shown(me: Me, p: Selectable<EventProposalTable>) {
      const reqs = p.requirement_ids.length
        ? await db.selectFrom('requirement').innerJoin('badge', 'badge.id', 'requirement.badge_id').select(['requirement.id', 'requirement.badge_id', 'requirement.code', 'badge.name']).where('requirement.id', 'in', p.requirement_ids).orderBy('badge.name').orderBy('requirement.position').execute()
        : []
      const open = p.status === 'waiting' || p.status === 'returned'
      return {
        id: p.id, by: p.by_name, mine: p.by_person === me.id, title: p.title, kind: p.kind, startsAt: p.starts_at.toISOString(), endsAt: p.ends_at ? p.ends_at.toISOString() : null, location: p.location, why: p.why,
        costYouthCents: p.cost_youth_cents, bring: p.bring, leads: p.leads, timetable: p.timetable, areas: p.areas,
        requirements: reqs.map((r) => ({ id: r.id, badgeId: r.badge_id, badgeName: r.name, code: r.code })),
        status: p.status, note: p.note, decidedBy: p.decided_by, decidedAt: p.decided_at ? p.decided_at.toISOString() : null, eventId: p.event_id, createdAt: p.created_at.toISOString(),
        may: { change: open && p.by_person === me.id, decide: p.status === 'waiting' && schedules(me) },
      }
    }
    async function columns(b: ProposalInput) {
      const ids = [...new Set(b.requirementIds)]
      const known = ids.length ? (await db.selectFrom('requirement').select('id').where('id', 'in', ids).execute()).map((r) => r.id) : []
      return {
        title: b.title.trim(), kind: b.kind, starts_at: new Date(b.startsAt), ends_at: b.endsAt ? new Date(b.endsAt) : null, location: b.location.trim(), why: b.why.trim(),
        cost_youth_cents: b.costYouthCents, bring: b.bring.trim(), leads: b.leads.trim(),
        timetable: JSON.stringify(b.timetable.map((t) => ({ day: t.day, starts: t.starts, title: t.title.trim() }))), areas: [...new Set(b.areas)] as string[], requirement_ids: known,
      }
    }
    const wrong = (b: ProposalInput) => (b.endsAt && new Date(b.endsAt) <= new Date(b.startsAt) ? 'It ends before it starts.' : new Date(b.startsAt) < new Date() ? 'Choose a day that is still to come.' : '')

    // A scout sees their own; leaders see all of them, newest first.
    app.get('/api/proposals', { schema: { response: { 200: Type.Array(Proposal) } } }, async (req) => {
      const me = req.me!
      if (!seesAll(me) && !proposes(me)) return []
      let q = db.selectFrom('event_proposal').selectAll().orderBy('created_at', 'desc').limit(60)
      // Scouters see their section's; a scout sees their own.
      q = seesAll(me) ? q.where('section_id', '=', sectionOf(me)) : q.where('by_person', '=', me.id)
      return Promise.all((await q.execute()).map((p) => shown(me, p)))
    })

    app.get('/api/proposals/:id', { schema: { params: Id, response: { 200: Proposal, 404: Problem } } }, async (req, reply) => {
      const p = await db.selectFrom('event_proposal').selectAll().where('id', '=', req.params.id).executeTakeFirst()
      if (!p || !sees(req.me!, p)) return reply.code(404).send({ error: 'no such suggestion' })
      return shown(req.me!, p)
    })

    app.post('/api/proposals', { schema: { body: ProposalInput, response: { 201: Type.Object({ id: Type.Integer() }), 400: Problem, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!proposes(me)) return reply.code(403).send({ error: 'not allowed' })
      const problem = wrong(req.body)
      if (problem) return reply.code(400).send({ error: problem })
      const open = await db.selectFrom('event_proposal').select((eb) => eb.fn.countAll<string>().as('n')).where('by_person', '=', me.id).where('status', 'in', ['waiting', 'returned']).executeTakeFirstOrThrow()
      if (Number(open.n) >= 5) return reply.code(400).send({ error: 'You have five suggestions waiting. Wait for an answer, or withdraw one.' })
      const made = await db.insertInto('event_proposal').values({ ...(await columns(req.body)), by_person: me.id, by_name: me.name, section_id: sectionOf(me) }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'event suggested', { proposal: made.id, title: req.body.title })
      return reply.code(201).send({ id: made.id })
    })

    // Its scout changes it while it waits or after it was sent back; it then waits again.
    app.put('/api/proposals/:id', { schema: { params: Id, body: ProposalInput, response: { 200: Type.Object({ id: Type.Integer() }), 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const p = await db.selectFrom('event_proposal').selectAll().where('id', '=', req.params.id).executeTakeFirst()
      if (!p || !sees(me, p)) return reply.code(404).send({ error: 'no such suggestion' })
      if (p.by_person !== me.id || (p.status !== 'waiting' && p.status !== 'returned')) return reply.code(403).send({ error: 'not allowed' })
      const problem = wrong(req.body)
      if (problem) return reply.code(400).send({ error: problem })
      await db.updateTable('event_proposal').set({ ...(await columns(req.body)), status: 'waiting', updated_at: new Date() }).where('id', '=', p.id).execute()
      await audit(db, me, 'event suggestion changed', { proposal: p.id })
      return { id: p.id }
    })

    app.delete('/api/proposals/:id', { schema: { params: Id, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const p = await db.selectFrom('event_proposal').selectAll().where('id', '=', req.params.id).executeTakeFirst()
      if (!p || !sees(me, p)) return reply.code(404).send({ error: 'no such suggestion' })
      if (p.by_person !== me.id || p.status === 'approved') return reply.code(403).send({ error: 'not allowed' })
      await db.deleteFrom('event_proposal').where('id', '=', p.id).execute()
      await audit(db, me, 'event suggestion withdrawn', { proposal: p.id, title: p.title })
      return reply.code(204).send(null)
    })

    app.post('/api/proposals/:id/decision', { schema: { params: Id, body: ProposalDecision, response: { 200: Type.Object({ id: Type.Integer(), eventId: Type.Union([Type.Null(), Type.Integer()]) }), 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send({ error: 'not allowed' })
      const p = await db.selectFrom('event_proposal').selectAll().where('id', '=', req.params.id).executeTakeFirst()
      if (!p) return reply.code(404).send({ error: 'no such suggestion' })
      if (p.status !== 'waiting') return reply.code(409).send({ error: 'This one has been answered already.' })
      const note = req.body.note.trim()
      const decided = { note, decided_by: me.name, decided_at: new Date(), updated_at: new Date() }
      if (req.body.decision !== 'approve') {
        if (!note) return reply.code(400).send({ error: 'Say why, so the scout knows what to do next.' })
        await db.updateTable('event_proposal').set({ ...decided, status: req.body.decision === 'return' ? 'returned' : 'declined' }).where('id', '=', p.id).execute()
        await audit(db, me, req.body.decision === 'return' ? 'event suggestion sent back' : 'event suggestion declined', { proposal: p.id, title: p.title })
        return { id: p.id, eventId: null }
      }
      // Approved: it becomes an event, youth-led, not yet open for sign-up; its timetable and kit list go to the camp plan.
      const eventId = await db.transaction().execute(async (trx) => {
        const description = [p.why, p.leads ? `Who leads what:\n${p.leads}` : ''].filter(Boolean).join('\n\n')
        const e = await trx.insertInto('event').values({
          title: p.title, kind: p.kind, starts_at: p.starts_at, ends_at: p.ends_at, location: p.location, description, aims: p.why, cost_youth_cents: p.cost_youth_cents,
          areas: p.areas, requirement_ids: p.requirement_ids, led_by: 'youth', lead: p.by_name, signups_open: false, section_id: p.section_id, sections: [p.section_id],
        }).returning('id').executeTakeFirstOrThrow()
        if (p.timetable.length)
          await trx.insertInto('camp_block').values(p.timetable.map((t) => ({ event_id: e.id, day: t.day, starts: t.starts, title: t.title, kind: 'activity' as const, by_person: p.by_person, by_name: p.by_name }))).execute()
        const kit = p.bring.split('\n').map((l) => l.trim().slice(0, 120)).filter(Boolean).slice(0, 100)
        if (kit.length) await trx.insertInto('camp_plan').values({ event_id: e.id, gear_personal: JSON.stringify(kit) }).execute()
        await trx.updateTable('event_proposal').set({ ...decided, status: 'approved', event_id: e.id }).where('id', '=', p.id).execute()
        return e.id
      })
      await audit(db, me, 'event suggestion approved', { proposal: p.id, event: eventId, title: p.title, from: p.by_name })
      return { id: p.id, eventId }
    })
  }
}
