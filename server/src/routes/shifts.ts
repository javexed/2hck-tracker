// Shifts: time slots of an event (a fundraiser table, a service day) that people sign up for. Those who
// plan events set them; a family signs up its own, a Scouter who sees the roster anyone. A youth who came
// gets the hours of their own shifts as service hours when the event says they count.
// A sheet can instead have families say every place they could take ("offers"), and whoever plans events
// sets the schedule from them and sends it: until then nothing is promised and a family sees only its offers.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely } from 'kysely'
import { Problem, SMS_MAX, Shifts, ShiftSignupInput, ShiftsInput, ShiftsSent, type Me } from 'shared'
import type { Database } from '../db.js'
import { audit, inSection, membersWithin, ownMemberIds, schedules, sectionOf, seesRoster } from '../rules.js'
import { syncEventCounts } from '../counters.js'
import type { Messenger } from './messages.js'

const TZ = 'America/Toronto'
const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' })
const clock = (d: Date) => d.toLocaleTimeString('en-CA', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace(':00', '')
/** "Sat, Mar 6, 9 a.m. to 11 a.m.: Morning table", or the title alone for what has no time. */
export const shiftLine = (s: { title: string; starts_at: Date | null; ends_at: Date | null }) => (s.starts_at && s.ends_at ? `${dayOf(s.starts_at)}, ${clock(s.starts_at)} to ${clock(s.ends_at)}: ${s.title}` : s.title)

export function shiftRoutes(db: Kysely<Database>, post?: () => Pick<Messenger, 'send'>, publicUrl = ''): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }
    const eventOf = (id: number) => db.selectFrom('event').select(['id', 'title', 'status', 'sections', 'leaders_only', 'adults_only', 'no_attendance', 'shift_hours_count', 'shifts_decided', 'shifts_published_at', 'starts_at', 'ends_at']).where('id', '=', id).executeTakeFirst()
    type Ev = NonNullable<Awaited<ReturnType<typeof eventOf>>>
    /** Offers are being taken: nothing is promised yet. */
    const collecting = (e: Ev) => e.shifts_decided && !e.shifts_published_at
    const open = (e: Ev) => e.status !== 'cancelled' && !e.no_attendance && (e.ends_at ?? new Date(e.starts_at.getTime() + 86400000)) > new Date()

    async function all(e: Ev, me: Me) {
      const shifts = await db.selectFrom('event_shift').selectAll().where('event_id', '=', e.id).orderBy(sql`starts_at nulls last`).orderBy('id').execute()
      const on = shifts.length
        ? await db.selectFrom('event_shift_signup').innerJoin('member', 'member.id', 'event_shift_signup.member_id')
            .select(['event_shift_signup.shift_id', 'event_shift_signup.note', 'event_shift_signup.offered', 'event_shift_signup.assigned', 'event_shift_signup.told', 'member.id', 'member.first_name', 'member.last_name']).where('shift_id', 'in', shifts.map((s) => s.id)).orderBy('member.first_name').orderBy('member.last_name').execute()
        : []
      const leader = seesRoster(me)
      const own = await ownMemberIds(db, me)
      // Whom they may put on a shift: their own (a youth only when the event is for youth); a Scouter, everyone of the event's sections and every adult.
      const ownRows = own.size ? await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind', 'section_id']).where('id', 'in', [...own]).where('status', '=', 'active').execute() : []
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
        // A place kept for one section's youth is not shown to a family with youth only in the others.
        shifts: shifts.filter((s) => leader || s.section_id === null || !ownRows.some((m) => m.kind === 'youth') || ownRows.some((m) => m.kind === 'youth' && m.section_id === s.section_id)).map((s) => {
          const rows = on.filter((o) => o.shift_id === s.id)
          const theirs = rows.filter((o) => o.assigned)
          const shown = (list: typeof rows) => list.filter((o) => leader || own.has(o.id)).map((o) => ({ memberId: o.id, name: `${o.first_name} ${o.last_name}`.trim(), note: o.note }))
          // While the schedule is being made, a family is shown what it offered, not the draft.
          const draft = collecting(e) && !leader
          return {
            id: s.id, title: s.title, startsAt: s.starts_at?.toISOString() ?? null, endsAt: s.ends_at?.toISOString() ?? null, wanted: s.wanted, taken: draft ? 0 : theirs.length, for: s.audience, sectionId: s.section_id,
            people: draft ? [] : shown(theirs),
            offers: shown(draft ? rows.filter((o) => o.offered) : rows.filter((o) => o.offered && !o.assigned)),
          }
        }),
        decided: e.shifts_decided,
        publishedAt: e.shifts_published_at?.toISOString() ?? null,
        toTell: schedules(me) && e.shifts_decided ? new Set([...on.filter((o) => o.assigned !== o.told).map((o) => o.id), ...(e.shifts_published_at ? [] : on.filter((o) => o.offered).map((o) => o.id))]).size : 0,
        pick,
        may: { manage: schedules(me), signUp: open(e) && pick.length > 0 },
      }
    }

    type Shift = { id: number; audience: string; section_id: number | null }
    /** Why this member cannot take this place, if they cannot. */
    const fits = (e: Ev, shift: Shift, member: { kind: string; section_id: number }) =>
      (e.leaders_only || e.adults_only) && member.kind === 'youth' ? 'not allowed' : shift.section_id !== null && member.kind === 'youth' && member.section_id !== shift.section_id ? 'That one is for another section.' : shift.audience === 'adults' && member.kind === 'youth' ? 'That one is for adults.' : shift.audience === 'youth' && member.kind !== 'youth' ? 'That one is for youth.' : ''
    /** A sign-up as it now stands: kept while it says something (an offer, a place, or a place they were told of and have lost), gone otherwise. */
    const leave = (shiftId: number, memberId: number, now: { offered: boolean; assigned: boolean; told: boolean }, via: Kysely<Database> = db) =>
      now.offered || now.assigned || now.told
        ? via.updateTable('event_shift_signup').set({ offered: now.offered, assigned: now.assigned }).where('shift_id', '=', shiftId).where('member_id', '=', memberId).execute()
        : via.deleteFrom('event_shift_signup').where('shift_id', '=', shiftId).where('member_id', '=', memberId).execute()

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
          const values = { title: s.title.trim(), starts_at: s.startsAt ? new Date(s.startsAt) : null, ends_at: s.endsAt ? new Date(s.endsAt) : null, wanted: s.wanted, audience: s.for ?? 'anyone', section_id: s.sectionId && e.sections.includes(s.sectionId) ? s.sectionId : null }
          if (s.id) await tx.updateTable('event_shift').set(values).where('id', '=', s.id).where('event_id', '=', e.id).execute()
          else await tx.insertInto('event_shift').values({ event_id: e.id, ...values }).execute()
        }
        const decided = req.body.decided ?? e.shifts_decided
        await tx.updateTable('event').set({ shift_hours_count: req.body.hoursCount, shifts_decided: decided, ...(decided ? {} : { shifts_published_at: null }), updated_at: new Date() }).where('id', '=', e.id).execute()
        // First come, first served again: what was only offered goes.
        if (!decided) await tx.deleteFrom('event_shift_signup').where('assigned', '=', false).where('shift_id', 'in', tx.selectFrom('event_shift').select('id').where('event_id', '=', e.id)).execute()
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
      const member = await db.selectFrom('member').select(['id', 'kind', 'section_id']).where('id', '=', req.params.memberId).executeTakeFirst()
      if (!member) return reply.code(404).send({ error: 'no such member' })
      if (!seesRoster(me) && !open(e)) return reply.code(409).send({ error: 'Sign-ups for this event are closed. Please ask a Scouter.' })
      const fit = fits(e, shift, member)
      if (req.body.on && fit) return reply.code(fit === 'not allowed' ? 403 : 409).send({ error: fit })
      const note = req.body.note?.trim()
      const row = await db.selectFrom('event_shift_signup').select(['offered', 'assigned', 'told']).where('shift_id', '=', shift.id).where('member_id', '=', member.id).executeTakeFirst()
      if (collecting(e)) {
        // An offer: any number may make one, and nothing is promised.
        if (req.body.on) await db.insertInto('event_shift_signup').values({ shift_id: shift.id, member_id: member.id, note: note ?? '', offered: true, assigned: false })
          .onConflict((oc) => oc.columns(['shift_id', 'member_id']).doUpdateSet({ offered: true, ...(note === undefined ? {} : { note }) })).execute()
        else if (row) await leave(shift.id, member.id, { ...row, offered: false, assigned: false })
      } else if (req.body.on) {
        const full = await db.transaction().execute(async (tx) => {
          // One at a time for a shift, so the last place is not given twice.
          await tx.selectFrom('event_shift').select('id').where('id', '=', shift.id).forUpdate().execute()
          const { n } = await tx.selectFrom('event_shift_signup').select((eb) => eb.fn.countAll<string>().as('n')).where('shift_id', '=', shift.id).where('assigned', '=', true).where('member_id', '<>', member.id).executeTakeFirstOrThrow()
          if (shift.wanted > 0 && Number(n) >= shift.wanted && !schedules(me)) return true
          // Signing up again changes the note, when one is sent. A place they took themselves needs no telling.
          await tx.insertInto('event_shift_signup').values({ shift_id: shift.id, member_id: member.id, note: note ?? '', assigned: true, told: true })
            .onConflict((oc) => oc.columns(['shift_id', 'member_id']).doUpdateSet({ assigned: true, told: true, ...(note === undefined ? {} : { note }) })).execute()
          return false
        })
        if (full) return reply.code(409).send({ error: 'That one is full.' })
      } else if (row) {
        // Once the schedule is sent, a change goes through whoever set it.
        if (e.shifts_decided && row.assigned && !schedules(me)) return reply.code(409).send({ error: 'The schedule is set. Please ask a Scouter to change it.' })
        await leave(shift.id, member.id, { ...row, offered: false, assigned: false })
      }
      await syncEventCounts(db, e.id)
      return all(e, me)
    })

    // ---- Setting the schedule, for those who plan events ----
    const Sheet = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const planning = async (me: Me, id: number) => {
      if (!schedules(me)) return 403 as const
      const e = await eventOf(id)
      return e && e.shifts_decided ? e : (404 as const)
    }
    const refuse = { 403: no, 404: { error: 'no such sign-up sheet' } }

    // Someone is put on a place, or taken off it. Nobody is told until the schedule is sent.
    app.put('/api/events/:id/shifts/:shiftId/assign/:memberId', {
      schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }), shiftId: Type.Integer({ minimum: 1 }), memberId: Type.Integer({ minimum: 1 }) }), body: Type.Object({ on: Type.Boolean() }), response: { 200: Shifts, 403: Problem, 404: Problem, 409: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const e = await planning(me, req.params.id)
      if (typeof e === 'number') return reply.code(e).send(refuse[e])
      const shift = await db.selectFrom('event_shift').select(['id', 'audience', 'section_id']).where('id', '=', req.params.shiftId).where('event_id', '=', e.id).executeTakeFirst()
      const [within] = await membersWithin(db, me, [req.params.memberId], e.sections, true)
      const member = shift && within ? await db.selectFrom('member').select(['id', 'kind', 'section_id']).where('id', '=', req.params.memberId).executeTakeFirst() : undefined
      if (!shift || !member) return reply.code(404).send({ error: 'no such shift or member' })
      const fit = fits(e, shift, member)
      if (req.body.on && fit) return reply.code(409).send({ error: fit === 'not allowed' ? 'This event is not for youth.' : fit })
      const row = await db.selectFrom('event_shift_signup').select(['offered', 'assigned', 'told']).where('shift_id', '=', shift.id).where('member_id', '=', member.id).executeTakeFirst()
      if (req.body.on) await db.insertInto('event_shift_signup').values({ shift_id: shift.id, member_id: member.id, assigned: true }).onConflict((oc) => oc.columns(['shift_id', 'member_id']).doUpdateSet({ assigned: true })).execute()
      else if (row) await leave(shift.id, member.id, { ...row, assigned: false })
      await syncEventCounts(db, e.id)
      return all(e, me)
    })

    // A schedule from the offers: the places still open are filled, those with the fewest takers first, and each
    // goes to whoever has the fewest places so far and is not already somewhere else at that time. Nothing set by hand is undone.
    app.post('/api/events/:id/shifts/suggest', { schema: { params: Sheet, response: { 200: Shifts, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const e = await planning(me, req.params.id)
      if (typeof e === 'number') return reply.code(e).send(refuse[e])
      await db.transaction().execute(async (tx) => {
        const shifts = await tx.selectFrom('event_shift').selectAll().where('event_id', '=', e.id).orderBy('id').forUpdate().execute()
        if (!shifts.length) return
        const rows = await tx.selectFrom('event_shift_signup').selectAll().where('shift_id', 'in', shifts.map((s) => s.id)).orderBy('created_at').orderBy('member_id').execute()
        const byId = new Map(shifts.map((s) => [s.id, s]))
        const has = new Map<number, number[]>()
        for (const r of rows) if (r.assigned) has.set(r.member_id, [...(has.get(r.member_id) ?? []), r.shift_id])
        const clash = (a: number, b: number) => { const x = byId.get(a)!, y = byId.get(b)!; return !!x.starts_at && !!x.ends_at && !!y.starts_at && !!y.ends_at && x.starts_at < y.ends_at && y.starts_at < x.ends_at }
        const free = (shiftId: number, memberId: number) => !(has.get(memberId) ?? []).some((other) => clash(shiftId, other))
        const waiting = new Map(shifts.map((s) => [s.id, rows.filter((r) => r.shift_id === s.id && r.offered && !r.assigned).map((r) => r.member_id)]))
        const offers = (memberId: number) => [...waiting.values()].filter((list) => list.includes(memberId)).length
        const need = (s: (typeof shifts)[number]) => (s.wanted ? s.wanted - rows.filter((r) => r.shift_id === s.id && r.assigned).length - given.filter((g) => g.shift === s.id).length : Infinity)
        const given: { shift: number; member: number }[] = []
        for (;;) {
          // The place hardest to fill comes first.
          const next = shifts.map((s) => ({ s, can: waiting.get(s.id)!.filter((m) => free(s.id, m)), need: need(s) })).filter((x) => x.need > 0 && x.can.length).sort((a, b) => (a.can.length - Math.min(a.need, 1e6)) - (b.can.length - Math.min(b.need, 1e6)) || a.s.id - b.s.id)[0]
          if (!next) break
          const who = [...next.can].sort((a, b) => (has.get(a)?.length ?? 0) - (has.get(b)?.length ?? 0) || offers(a) - offers(b))[0]!
          given.push({ shift: next.s.id, member: who })
          has.set(who, [...(has.get(who) ?? []), next.s.id])
          waiting.set(next.s.id, waiting.get(next.s.id)!.filter((m) => m !== who))
        }
        for (const g of given) await tx.updateTable('event_shift_signup').set({ assigned: true }).where('shift_id', '=', g.shift).where('member_id', '=', g.member).execute()
        await syncEventCounts(tx, e.id)
      })
      await audit(db, me, 'schedule suggested', { event: e.id })
      return all(e, me)
    })

    // Start again, before anything is sent: everyone comes off, and the offers stay.
    app.post('/api/events/:id/shifts/clear', { schema: { params: Sheet, response: { 200: Shifts, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      const e = await planning(me, req.params.id)
      if (typeof e === 'number') return reply.code(e).send(refuse[e])
      if (e.shifts_published_at) return reply.code(409).send({ error: 'The schedule has been sent. Change it one place at a time.' })
      const ids = db.selectFrom('event_shift').select('id').where('event_id', '=', e.id)
      await db.deleteFrom('event_shift_signup').where('shift_id', 'in', ids).where('offered', '=', false).where('told', '=', false).execute()
      await db.updateTable('event_shift_signup').set({ assigned: false }).where('shift_id', 'in', ids).execute()
      await syncEventCounts(db, e.id)
      return all(e, me)
    })

    // The schedule is sent: each person whose places are new or changed is told what they are on (a youth's
    // family is told). The first time, those who offered and are not needed are thanked. After that the sheet
    // takes sign-ups for the places still open, first come, first served.
    app.post('/api/events/:id/shifts/publish', { schema: { params: Sheet, response: { 200: ShiftsSent, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const e = await planning(me, req.params.id)
      if (typeof e === 'number') return reply.code(e).send(refuse[e])
      const first = !e.shifts_published_at
      const shifts = await db.selectFrom('event_shift').selectAll().where('event_id', '=', e.id).orderBy(sql`starts_at nulls last`).orderBy('id').execute()
      const rows = shifts.length ? await db.selectFrom('event_shift_signup').innerJoin('member', 'member.id', 'event_shift_signup.member_id')
        .select(['event_shift_signup.shift_id', 'event_shift_signup.offered', 'event_shift_signup.assigned', 'event_shift_signup.told', 'member.id', 'member.first_name', 'member.last_name']).where('shift_id', 'in', shifts.map((s) => s.id)).execute() : []
      const tell = [...new Set(rows.filter((r) => r.assigned !== r.told || (first && r.offered)).map((r) => r.id))]
      // Marked before anything goes out, so a second press does not send it twice.
      await db.transaction().execute(async (tx) => {
        if (first) await tx.updateTable('event').set({ shifts_published_at: new Date() }).where('id', '=', e.id).execute()
        if (tell.length) {
          const ids = shifts.map((s) => s.id)
          await tx.updateTable('event_shift_signup').set((eb) => ({ told: eb.ref('assigned') })).where('shift_id', 'in', ids).where('member_id', 'in', tell).execute()
          await tx.deleteFrom('event_shift_signup').where('shift_id', 'in', ids).where('offered', '=', false).where('assigned', '=', false).execute()
        }
      })
      let told = 0
      const unreached: string[] = []
      const page = publicUrl ? `${publicUrl}/events/${e.id}#sign-up-sheet` : ''
      for (const id of tell) {
        const theirs = rows.filter((r) => r.id === id)
        const name = `${theirs[0]!.first_name} ${theirs[0]!.last_name}`.trim(), firstName = theirs[0]!.first_name
        const on = shifts.filter((s) => theirs.some((r) => r.shift_id === s.id && r.assigned))
        const lines = on.map(shiftLine)
        const body = [
          first ? `The schedule for ${e.title} is set.` : `The schedule for ${e.title} has changed.`,
          on.length ? `${name} is on:\n${lines.map((l) => `- ${l}`).join('\n')}` : first ? `${name} is not needed on a shift this time. Thank you for offering.` : `${name} is no longer on a shift.`,
          `To change this, please ask a Scouter.${page ? `\n\n${page}` : ''}`,
        ].join('\n\n')
        const sms = `${e.title}: ${on.length ? `${firstName} is on ${lines.join('; ')}` : first ? `${firstName} is not needed on a shift this time. Thank you for offering` : `${firstName} is no longer on a shift`}.`
        const r = post ? await post().send({ me, name: me.name }, { audience: { kind: 'members', memberIds: [id] }, subject: `${first ? 'Schedule' : 'Schedule changed'}: ${e.title}`, body, smsText: sms.length > SMS_MAX ? `${e.title}: the schedule is ${first ? 'set' : 'changed'}. ${firstName} is on ${on.length} ${on.length === 1 ? 'shift' : 'shifts'}; see your email or the tracker.` : sms, urgent: false }, sectionOf(me)).catch((err: unknown) => ({ error: String(err) })) : { error: 'no messages here' }
        if ('id' in r) told++
        else unreached.push(name)
      }
      await audit(db, me, first ? 'schedule sent' : 'schedule changes sent', { event: e.id, told, unreached: unreached.length })
      return { sheet: await all((await eventOf(e.id))!, me), told, unreached }
    })
  }
}
