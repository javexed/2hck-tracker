// Recording progress: sign-offs, "ready for review", awards, tallies.
// Every answer is the member's badge page afresh, so the screen shows what
// the rules now make of it. Every change is in the audit log.
import { dayAt } from '../wallclock.js'
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { AwardInput, MarkInput, MemberBadge, Problem, TallyInput } from 'shared'
import type { Database } from '../db.js'
import { audit, marksReady, signsOff } from '../rules.js'
import { mayViewMember, memberBadge } from './progress.js'

/** A day as a moment: noon in Toronto, so it reads as that day wherever it is shown. */
export const noonOn = (day: string) => dayAt(day, 12)

const MemberReq = Type.Object({ id: Type.Integer({ minimum: 1 }), requirementId: Type.String({ pattern: '^[A-Za-z0-9_.]{1,100}$' }) })
const MemberBadgeParams = Type.Object({ id: Type.Integer({ minimum: 1 }), badgeId: Type.String({ pattern: '^[a-z0-9_]{1,80}$' }) })
const notFound = { error: 'no such member' }

export function signoffRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const requirement = (id: string) => db.selectFrom('requirement').select(['id', 'badge_id', 'counts']).where('id', '=', id).executeTakeFirst()

    app.put('/api/members/:id/requirements/:requirementId', {
      schema: { params: MemberReq, body: MarkInput, response: { 200: MemberBadge, 403: Problem, 404: Problem, 409: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, requirementId } = req.params
      if (!(await mayViewMember(db, me, id))) return reply.code(404).send(notFound)
      const r = await requirement(requirementId)
      if (!r || !r.counts) return reply.code(404).send({ error: 'no such requirement' })
      if (req.body.state === 'done' ? !signsOff(me) : !(await marksReady(db, me, id))) return reply.code(403).send({ error: 'not allowed' })
      // From a scout, "ready" is a claim for a parent to confirm; from a parent (or a leader) it is ready for review.
      const existing = await db.selectFrom('requirement_mark').select(['state', 'notes']).where('member_id', '=', id).where('requirement_id', '=', requirementId).executeTakeFirst()
      const state = req.body.state === 'ready' && me.role === 'youth' ? ('claimed' as const) : req.body.state
      if (state === 'claimed' && existing?.state === 'ready') return (await memberBadge(db, me, id, r.badge_id))! // already confirmed: nothing to undo
      const values = { state, at: noonOn(req.body.on), recorded_by: me.name, recorded_by_person: me.id, notes: req.body.notes.trim() || (existing?.state === 'claimed' ? existing.notes : ''), st_outing_id: null, source: 'tracker' as const }
      if (req.body.state === 'ready') {
        // Ready never undoes a sign-off.
        if (existing?.state === 'done') return reply.code(409).send({ error: 'already signed off' })
      }
      await db.insertInto('requirement_mark').values({ member_id: id, requirement_id: requirementId, ...values })
        .onConflict((oc) => oc.columns(['member_id', 'requirement_id']).doUpdateSet(values)).execute()
      await audit(db, me, state === 'done' ? 'requirement signed off' : state === 'claimed' ? 'requirement claimed by the scout' : 'requirement ready for review', { member: id, requirement: requirementId, on: req.body.on })
      return (await memberBadge(db, me, id, r.badge_id))!
    })

    app.delete('/api/members/:id/requirements/:requirementId', {
      schema: { params: MemberReq, response: { 200: MemberBadge, 403: Problem, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, requirementId } = req.params
      if (!(await mayViewMember(db, me, id))) return reply.code(404).send(notFound)
      const r = await requirement(requirementId)
      if (!r) return reply.code(404).send({ error: 'no such requirement' })
      const existing = await db.selectFrom('requirement_mark').select('state').where('member_id', '=', id).where('requirement_id', '=', requirementId).executeTakeFirst()
      if (!existing) return reply.code(404).send({ error: 'nothing recorded' })
      // A family can take back its own "ready"; a sign-off is the leaders'.
      if (existing.state === 'done' ? !signsOff(me) : !(await marksReady(db, me, id))) return reply.code(403).send({ error: 'not allowed' })
      await db.deleteFrom('requirement_mark').where('member_id', '=', id).where('requirement_id', '=', requirementId).execute()
      await audit(db, me, existing.state === 'done' ? 'sign-off removed' : 'ready for review removed', { member: id, requirement: requirementId })
      return (await memberBadge(db, me, id, r.badge_id))!
    })

    app.put('/api/members/:id/awards/:badgeId', {
      schema: { params: MemberBadgeParams, body: AwardInput, response: { 200: MemberBadge, 403: Problem, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, badgeId } = req.params
      if (!(await mayViewMember(db, me, id))) return reply.code(404).send(notFound)
      if (!signsOff(me)) return reply.code(403).send({ error: 'not allowed' })
      if (!(await db.selectFrom('badge').select('id').where('id', '=', badgeId).executeTakeFirst())) return reply.code(404).send({ error: 'no such badge' })
      const values = { at: noonOn(req.body.on), recorded_by: me.name, recorded_by_person: me.id, notes: req.body.notes.trim(), source: 'tracker' as const }
      await db.insertInto('badge_award').values({ member_id: id, badge_id: badgeId, ...values })
        .onConflict((oc) => oc.columns(['member_id', 'badge_id']).doUpdateSet(values)).execute()
      await audit(db, me, 'badge awarded', { member: id, badge: badgeId, on: req.body.on })
      return (await memberBadge(db, me, id, badgeId))!
    })

    app.delete('/api/members/:id/awards/:badgeId', {
      schema: { params: MemberBadgeParams, response: { 200: MemberBadge, 403: Problem, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, badgeId } = req.params
      if (!(await mayViewMember(db, me, id))) return reply.code(404).send(notFound)
      if (!signsOff(me)) return reply.code(403).send({ error: 'not allowed' })
      const gone = await db.deleteFrom('badge_award').where('member_id', '=', id).where('badge_id', '=', badgeId).returning('badge_id').executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'not awarded' })
      await audit(db, me, 'award removed', { member: id, badge: badgeId })
      return (await memberBadge(db, me, id, badgeId))!
    })

    app.post('/api/members/:id/tallies/:requirementId', {
      schema: { params: MemberReq, body: TallyInput, response: { 200: MemberBadge, 403: Problem, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, requirementId } = req.params
      if (!(await mayViewMember(db, me, id))) return reply.code(404).send(notFound)
      if (!signsOff(me)) return reply.code(403).send({ error: 'not allowed' })
      const r = await requirement(requirementId)
      if (!r) return reply.code(404).send({ error: 'no such requirement' })
      await db.insertInto('tally_entry').values({
        member_id: id, requirement_id: requirementId, kind: req.body.kind, amount: req.body.amount, at: noonOn(req.body.on),
        recorded_by: me.name, recorded_by_person: me.id, notes: req.body.notes.trim(), source: 'tracker',
      }).execute()
      await audit(db, me, 'tally entry added', { member: id, requirement: requirementId, kind: req.body.kind, amount: req.body.amount, on: req.body.on })
      return (await memberBadge(db, me, id, r.badge_id))!
    })

    app.delete('/api/members/:id/tallies/:requirementId/:entryId', {
      schema: { params: Type.Intersect([MemberReq, Type.Object({ entryId: Type.Integer({ minimum: 1 }) })]), response: { 200: MemberBadge, 403: Problem, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, requirementId, entryId } = req.params
      if (!(await mayViewMember(db, me, id))) return reply.code(404).send(notFound)
      if (!signsOff(me)) return reply.code(403).send({ error: 'not allowed' })
      const gone = await db.deleteFrom('tally_entry').where('id', '=', entryId).where('member_id', '=', id).where('requirement_id', '=', requirementId)
        .returning(['kind', 'amount']).executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such entry' })
      await audit(db, me, 'tally entry removed', { member: id, requirement: requirementId, entry: entryId, kind: gone.kind, amount: gone.amount })
      const r = (await requirement(requirementId))!
      return (await memberBadge(db, me, id, r.badge_id))!
    })
  }
}
