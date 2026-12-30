// Shifts: time slots of an event (a fundraiser table, a service day) that people sign up for. Those who
// plan events set them; a family signs up its own, a Scouter who sees the roster anyone. A youth who came
// gets the hours of their own shifts as service hours when the event says they count.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely } from 'kysely'
import { Problem, Shifts, ShiftSignupInput, ShiftsInput, type Me } from 'shared'
import type { Database } from '../db.js'
import { audit, inSection, membersWithin, ownMemberIds, schedules, sectionOf, seesRoster } from '../rules.js'
import { syncEventCounts } from '../counters.js'

export function shiftRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }
    const eventOf = (id: number) => db.selectFrom('event').select(['id', 'title', 'status', 'sections', 'leaders_only', 'adults_only', 'no_attendance', 'shift_hours_count', 'starts_at', 'ends_at']).where('id', '=', id).executeTakeFirst()
    type Ev = NonNullable<Awaited<ReturnType<typeof eventOf>>>
    const open = (e: Ev) => e.status !== 'cancelled' && !e.no_attendance && (e.ends_at ?? new Date(e.starts_at.getTime() + 86400000)) > new Date()

    async function all(e: Ev, me: Me) {
      const shifts = await db.selectFrom('event_shift').selectAll().where('event_id', '=', e.id).orderBy(sql`starts_at nulls last`).orderBy('id').execute()
      const on = shifts.length
        ? await db.selectFrom('event_shift_signup').innerJoin('member', 'member.id', 'event_shift_signup.member_id')
            .select(['event_shift_signup.shift_id', 'event_shift_signup.note', 'member.id', 'member.first_name', 'member.last_name']).where('shift_id', 'in', shifts.map((s) => s.id)).orderBy('member.first_name').orderBy('member.last_name').execute()
        : []
      const leader = seesRoster(me)
      const own = await ownMemberIds(db, me)
      // Whom they may put on a shift: their own (a youth only when the event is for youth); a Scouter, everyone of the event's sections and every adult.
      const ownRows = own.size ? await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind']).where('id', 'in', [...own]).where('status', '=', 'active').execute() : []
      const rest = leader
        ? await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind']).where('status', '=', 'active')
            .where((eb) => eb.or([eb.and([eb('kind', '=', 'youth'), inSection(db, e.sections.length ? e.sections : [sectionOf(me)])(eb)]), eb('kind', '=', 'leader')])).orderBy('first_name').orderBy('last_name').execute()
        : []
      const pick = [...ownRows.map((m) => ({ ...m, own: true })), ...rest.filter((m) => !own.has(m.id)).map((m) => ({ ...m, own: false }))]
        .filter((m) => !((e.leaders_only || e.adults_only) && m.kind === 'youth')).map((m) => ({ memberId: m.id, name: `${m.first_name} ${m.last_name}`.trim(), own: m.own, youth: m.kind === 'youth' }))
      // An adult with no record of their own (a parent, mostly) may still sign up: the record is made when they do.
      if (me.role !== 'youth' && !(e.leaders_only && !leader) && !ownRows.some((m) => m.kind !== 'youth')) pick.unshift({ memberId: 0, name: me.name, own: true, youth: false })
      return {
        // Hours on a shift count for youth: there are none at an event for adults.
        hoursCount: e.shift_hours_count && !e.adults_only && !e.leaders_only,
        shifts: shifts.map((s) => {
          const theirs = on.filter((o) => o.shift_id === s.id)
          return {
            id: s.id, title: s.title, startsAt: s.starts_at?.toISOString() ?? null, endsAt: s.ends_at?.toISOString() ?? null, wanted: s.wanted, taken: theirs.length, for: s.audience,
            people: theirs.filter((o) => leader || own.has(o.id)).map((o) => ({ memberId: o.id, name: `${o.first_name} ${o.last_name}`.trim(), note: o.note })),
          }
        }),
        pick,
        may: { manage: schedules(me), signUp: open(e) && pick.length > 0 },
      }
    }

    app.get('/api/events/:id/shifts', { schema: { params: Id, response: { 200: Shifts, 404: Problem } } }, async (req, reply) => {
      const e = await eventOf(req.params.id)
      return e ? all(e, req.me!) : reply.code(404).send({ error: 'no such event' })
    })

    // The whole set at once: a shift with its number is changed, one without is new, one left out is removed with its sign-ups.
    app.put('/api/events/:id/shifts', { schema: { params: Id, body: ShiftsInput, response: { 200: Shifts, 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send(no)
      const e = await eventOf(req.params.id)
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const half = req.body.shifts.find((s) => !s.startsAt !== !s.endsAt)
      if (half) return reply.code(400).send({ error: `“${half.title.trim()}” needs both a start and an end, or neither.` })
      const bad = req.body.shifts.find((s) => s.startsAt && s.endsAt && new Date(s.endsAt) <= new Date(s.startsAt))
      if (bad) return reply.code(400).send({ error: `“${bad.title.trim()}” ends before it starts.` })
      await db.transaction().execute(async (tx) => {
        const kept = req.body.shifts.flatMap((s) => (s.id ? [s.id] : []))
        let gone = tx.deleteFrom('event_shift').where('event_id', '=', e.id)
        if (kept.length) gone = gone.where('id', 'not in', kept)
        await gone.execute()
        for (const s of req.body.shifts) {
          const values = { title: s.title.trim(), starts_at: s.startsAt ? new Date(s.startsAt) : null, ends_at: s.endsAt ? new Date(s.endsAt) : null, wanted: s.wanted, audience: s.for ?? 'anyone' }
          if (s.id) await tx.updateTable('event_shift').set(values).where('id', '=', s.id).where('event_id', '=', e.id).execute()
          else await tx.insertInto('event_shift').values({ event_id: e.id, ...values }).execute()
        }
        await tx.updateTable('event').set({ shift_hours_count: req.body.hoursCount, updated_at: new Date() }).where('id', '=', e.id).execute()
        await syncEventCounts(tx, e.id)
      })
      await audit(db, me, 'shifts changed', { event: e.id, shifts: req.body.shifts.length })
      return all((await eventOf(e.id))!, me)
    })

    app.put('/api/events/:id/shifts/:shiftId/members/:memberId', {
      schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }), shiftId: Type.Integer({ minimum: 1 }), memberId: Type.Integer({ minimum: 1 }) }), body: ShiftSignupInput, response: { 200: Shifts, 403: Problem, 404: Problem, 409: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const e = await eventOf(req.params.id)
      const shift = e ? await db.selectFrom('event_shift').selectAll().where('id', '=', req.params.shiftId).where('event_id', '=', e.id).executeTakeFirst() : undefined
      if (!e || !shift) return reply.code(404).send({ error: 'no such shift' })
      // Their own, or for a Scouter who sees the roster anyone of their sections or the event's, and any adult.
      const own = (await ownMemberIds(db, me)).has(req.params.memberId)
      const [within] = seesRoster(me) ? await membersWithin(db, me, [req.params.memberId], e.sections, true) : []
      if (!own && !within) return reply.code(403).send(no)
      const member = await db.selectFrom('member').select(['id', 'kind']).where('id', '=', req.params.memberId).executeTakeFirst()
      if (!member) return reply.code(404).send({ error: 'no such member' })
      if (!seesRoster(me) && !open(e)) return reply.code(409).send({ error: 'Sign-ups for this event are closed. Please ask a Scouter.' })
      if (req.body.on) {
        if ((e.leaders_only || e.adults_only) && member.kind === 'youth') return reply.code(403).send(no)
        if (shift.audience === 'adults' && member.kind === 'youth') return reply.code(409).send({ error: 'That one is for adults.' })
        if (shift.audience === 'youth' && member.kind !== 'youth') return reply.code(409).send({ error: 'That one is for youth.' })
        const full = await db.transaction().execute(async (tx) => {
          // One at a time for a shift, so the last place is not given twice.
          await tx.selectFrom('event_shift').select('id').where('id', '=', shift.id).forUpdate().execute()
          const { n } = await tx.selectFrom('event_shift_signup').select((eb) => eb.fn.countAll<string>().as('n')).where('shift_id', '=', shift.id).where('member_id', '<>', member.id).executeTakeFirstOrThrow()
          if (shift.wanted > 0 && Number(n) >= shift.wanted && !schedules(me)) return true
          const note = req.body.note?.trim()
          // Signing up again changes the note, when one is sent.
          await tx.insertInto('event_shift_signup').values({ shift_id: shift.id, member_id: member.id, note: note ?? '' }).onConflict((oc) => (note === undefined ? oc.doNothing() : oc.columns(['shift_id', 'member_id']).doUpdateSet({ note }))).execute()
          return false
        })
        if (full) return reply.code(409).send({ error: 'That one is full.' })
      } else await db.deleteFrom('event_shift_signup').where('shift_id', '=', shift.id).where('member_id', '=', member.id).execute()
      await syncEventCounts(db, e.id)
      return all(e, me)
    })
  }
}
