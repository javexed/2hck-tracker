// The calendar: every event for everyone signed in; leaders who see the
// roster get everyone's answers and attendance, a family its own youth's.
import type { FastifyPluginAsync } from 'fastify'
import { firstAidersGoing } from './reports.js'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely, Selectable } from 'kysely'
import { EVENT_KINDS, Birthday, AnswerInput, AttendanceInput, EventDetail, EventInput, EventSignoffInput, EventSignoffs, EventSummary, Problem, ScoutReviewInput, TroopReviewInput, approves, type Me, EventPlanInput } from 'shared'
import { eventIcs, icsName } from '../ics.js'
import type { Database, EventTable } from '../db.js'
import { audit, eventSections, has, inSection, membersWithin, onCalendars, ownMemberIds, schedules, sectionOf, seesLeaderEvents, seesRoster, signsOff } from '../rules.js'
import { noonOn } from './signoff.js'
import { syncEventCounts } from '../counters.js'

const iso = (d: Date | null) => (d ? d.toISOString() : null)

export function eventRoutes(db: Kysely<Database>, publicUrl = ''): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()

    /** A family's youth, with their answers and attendance for these events. */
    async function mine(me: Me, eventIds: number[]) {
      const own = [...(await ownMemberIds(db, me))]
      const result = new Map<number, { memberId: number; firstName: string; answer: 'yes' | 'no' | 'maybe' | null; guests: number; attended: boolean }[]>()
      if (!own.length || !eventIds.length) return result
      // Their youth, and themself when they are a leader or on the roster for the group. A leaders-only event is not a youth's to answer.
      const everyone = await db.selectFrom('member').select(['id', 'first_name', 'kind', 'section_id']).where('id', 'in', own).where('kind', 'in', ['youth', 'leader', 'other']).orderBy('kind').orderBy('first_name').execute()
      if (!everyone.length) return result
      const facts = await db.selectFrom('event').select(['id', 'leaders_only', 'sections']).where('id', 'in', eventIds).execute()
      const adultsOnly = new Set(facts.filter((x) => x.leaders_only).map((x) => x.id))
      // A youth is asked about the events of their own section.
      const forSection = new Map(facts.map((x) => [x.id, x.sections]))
      const members = everyone
      const ids = members.map((m) => m.id)
      const signups = await db.selectFrom('event_signup').select(['event_id', 'member_id', 'answer', 'guests']).where('event_id', 'in', eventIds).where('member_id', 'in', ids).execute()
      const came = await db.selectFrom('event_attendance').select(['event_id', 'member_id']).where('event_id', 'in', eventIds).where('member_id', 'in', ids).execute()
      for (const e of eventIds)
        result.set(e, members.filter((m) => m.kind === 'youth' ? !adultsOnly.has(e) && (forSection.get(e) ?? []).includes(m.section_id) : true).map((m) => ({
          memberId: m.id, firstName: m.first_name,
          answer: signups.find((s) => s.event_id === e && s.member_id === m.id)?.answer ?? null,
          guests: signups.find((s) => s.event_id === e && s.member_id === m.id)?.guests ?? 0,
          attended: came.some((a) => a.event_id === e && a.member_id === m.id),
        })))
      return result
    }

    async function counts(eventIds: number[]) {
      const result = new Map<number, { yes: number; attended: number }>()
      if (!eventIds.length) return result
      const yes = await db.selectFrom('event_signup').select(['event_id', (eb) => eb.fn.countAll<string>().as('n')]).where('event_id', 'in', eventIds).where('answer', '=', 'yes').groupBy('event_id').execute()
      const came = await db.selectFrom('event_attendance').select(['event_id', (eb) => eb.fn.countAll<string>().as('n')]).where('event_id', 'in', eventIds).groupBy('event_id').execute()
      for (const e of eventIds) result.set(e, { yes: Number(yes.find((y) => y.event_id === e)?.n ?? 0), attended: Number(came.find((c) => c.event_id === e)?.n ?? 0) })
      return result
    }

    /** A family's own youth who came, with what each has said about it. */
    async function myReviews(me: Me, eventId: number) {
      const own = [...(await ownMemberIds(db, me))]
      if (!own.length) return []
      const rows = await db.selectFrom('event_attendance').innerJoin('member', 'member.id', 'event_attendance.member_id')
        .leftJoin('event_review', (j) => j.onRef('event_review.member_id', '=', 'member.id').on('event_review.event_id', '=', eventId))
        .select(['member.id', 'member.first_name', 'event_review.rating', 'event_review.went_well', 'event_review.change'])
        .where('event_attendance.event_id', '=', eventId).where('member.id', 'in', own).where('member.kind', '=', 'youth').orderBy('member.first_name').execute()
      return rows.map((r) => ({ memberId: r.id, firstName: r.first_name, rating: r.rating ?? null, wentWell: r.went_well ?? '', change: r.change ?? '' }))
    }

    const summary = (e: Selectable<EventTable>) => ({
      id: e.id, title: e.title, kind: e.kind, startsAt: iso(e.starts_at)!, endsAt: iso(e.ends_at), allDay: e.all_day, location: e.location, status: e.status, leadersOnly: e.leaders_only,
      sections: e.section_id && e.sections.includes(e.section_id) ? [e.section_id, ...e.sections.filter((x) => x !== e.section_id)] : e.sections,
    })

    app.get('/api/events', {
      schema: {
        querystring: Type.Object({ from: Type.Optional(Type.String({ format: 'date' })), to: Type.Optional(Type.String({ format: 'date' })), /** A Scouter: every section they may look at, on one calendar. */ all: Type.Optional(Type.Boolean()) }),
        response: { 200: Type.Array(EventSummary) },
      },
    }, async (req) => {
      const me = req.me!
      let q = db.selectFrom('event').selectAll().where(onCalendars(req.query.all && me.sections?.length ? me.sections.map((x) => x.id) : eventSections(me))).orderBy('starts_at')
      if (!seesLeaderEvents(me)) q = q.where('leaders_only', '=', false)
      if (req.query.from) q = q.where('starts_at', '>=', new Date(`${req.query.from}T00:00:00-05:00`))
      if (req.query.to) q = q.where('starts_at', '<', new Date(`${req.query.to}T00:00:00-05:00`))
      const events = await q.execute()
      const ids = events.map((e) => e.id)
      const [c, m] = seesRoster(me) ? [await counts(ids), new Map()] : [new Map(), await mine(me, ids)]
      return events.map((e) => ({ ...summary(e), counts: c.get(e.id) ?? null, mine: m.get(e.id) ?? [] }))
    })

    // Birthdays, from birth dates: for leaders who see the roster.
    app.get('/api/birthdays', { schema: { response: { 200: Type.Array(Birthday), 403: Problem } } }, async (req, reply) => {
      if (!seesRoster(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      const rows = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'birthdate']).where(inSection(db, sectionOf(req.me!))).where('status', '=', 'active').where('birthdate', 'is not', null).execute()
      return rows.map((m) => {
        const b: unknown = m.birthdate
        const [year, month, day] = (b instanceof Date ? b.toISOString() : String(b)).slice(0, 10).split('-').map(Number) as [number, number, number]
        return { memberId: m.id, name: `${m.first_name} ${m.last_name}`.trim(), month, day, year }
      })
    })

    app.get('/api/events/:id', {
      schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }) }), response: { 200: EventDetail, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const e = await db.selectFrom('event').selectAll().where('id', '=', req.params.id).executeTakeFirst()
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const leader = seesRoster(me)
      const requirements = e.requirement_ids.length
        ? await db.selectFrom('requirement').innerJoin('badge', 'badge.id', 'requirement.badge_id')
            .select(['requirement.id', 'requirement.badge_id', 'requirement.code', 'badge.name', 'badge.oas_skill', 'badge.oas_stage'])
            .where('requirement.id', 'in', e.requirement_ids).orderBy('badge.name').orderBy('requirement.position').execute()
        : []
      const camp = await db.selectFrom('camp_block').select('status').where('event_id', '=', e.id).execute()
      let people = null
      if (leader) {
        const rows = await db.selectFrom('member')
          .leftJoin('event_signup', (j) => j.onRef('event_signup.member_id', '=', 'member.id').on('event_signup.event_id', '=', e.id))
          .leftJoin('event_attendance', (j) => j.onRef('event_attendance.member_id', '=', 'member.id').on('event_attendance.event_id', '=', e.id))
          .select(['member.id', 'member.first_name', 'member.last_name', 'member.kind', 'event_signup.answer', 'event_signup.guests', 'event_attendance.member_id as came'])
          .where((eb) => eb.or([eb('event_signup.member_id', 'is not', null), eb('event_attendance.member_id', 'is not', null)]))
          .orderBy('member.kind', 'desc').orderBy('member.last_name').orderBy('member.first_name').execute()
        people = rows.filter((r) => !(e.leaders_only && r.kind === 'youth')).map((r) => ({ memberId: r.id, firstName: r.first_name, lastName: r.last_name, kind: r.kind, answer: r.answer ?? null, guests: r.guests ?? 0, attended: r.came !== null }))
      }
      return {
        ...summary(e),
        counts: leader ? ((await counts([e.id])).get(e.id) ?? null) : null,
        mine: (await mine(me, [e.id])).get(e.id) ?? [],
        description: e.description,
        leaderNotes: leader || has(me, 'administer') ? e.leader_notes : null,
        costYouthCents: e.cost_youth_cents,
        costLeaderCents: e.cost_leader_cents,
        guestsAllowed: e.guests_allowed, costGuestCents: e.cost_guest_cents, noAttendance: e.no_attendance,
        firstAiders: e.first_aiders, hospital: e.hospital, meetingPoint: e.meeting_point,
        firstAidersGoing: schedules(me) ? await firstAidersGoing(db, e.id) : '',
        pin: e.pin_lat !== null && e.pin_lon !== null ? { lat: e.pin_lat, lon: e.pin_lon } : null,
        route: schedules(me) ? e.route : null,
        evacuation: e.evacuation, emergencyDriver: e.emergency_driver, equipment: e.equipment, risks: e.risks,
        signupsOpen: e.signups_open,
        campBlocks: camp.filter((c) => c.status === 'agreed').length, campSuggested: camp.filter((c) => c.status === 'suggested').length,
        may: {
          edit: schedules(me),
          attendance: schedules(me) && !e.no_attendance,
          signOff: signsOff(me) && e.requirement_ids.length > 0,
          review: leader && e.starts_at < new Date(),
          answer: e.signups_open && !e.no_attendance && e.status !== 'cancelled' && (seesRoster(me) || (await ownMemberIds(db, me)).size > 0),
        },
        requirements: requirements.map((r) => ({ id: r.id, badgeId: r.badge_id, badgeName: r.name, code: r.code })),
        nights: e.nights, hikes: e.hikes, serviceHours: Number(e.service_hours),
        areas: e.areas, ledBy: e.led_by, lead: e.lead, aims: e.aims,
        review: (leader || approves(me.role)) && e.review ? { text: e.review, by: e.review_by, at: iso(e.review_at ?? null) } : null,
        reviews: leader || approves(me.role)
          ? (await db.selectFrom('event_review').innerJoin('member', 'member.id', 'event_review.member_id')
              .select(['member.id', 'member.first_name', 'member.last_name', 'event_review.rating', 'event_review.went_well', 'event_review.change'])
              .where('event_review.event_id', '=', e.id).orderBy('member.first_name').execute())
              .map((r) => ({ memberId: r.id, name: `${r.first_name} ${r.last_name}`.trim(), rating: r.rating, wentWell: r.went_well, change: r.change }))
          : null,
        myReviews: leader || e.starts_at > new Date() ? [] : await myReviews(me, e.id),
        people,
      }
    })

    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })

    // The event as a calendar file, for anyone signed in.
    app.get('/api/events/:id/calendar.ics', { schema: { params: Id } }, async (req, reply) => {
      const e = await db.selectFrom('event').selectAll().where('id', '=', req.params.id).executeTakeFirst()
      if (!e) return reply.code(404).send({ error: 'no such event' })
      return reply.header('content-type', 'text/calendar; charset=utf-8').header('content-disposition', `attachment; filename="${icsName(e.title)}"`)
        .send(eventIcs(e, publicUrl.replace(/^https?:\/\//, ''), publicUrl ? `${publicUrl}/events/${e.id}` : ''))
    })
    const columns = (b: EventInput) => ({
      title: b.title.trim(), kind: b.kind.trim(), starts_at: new Date(b.startsAt), ends_at: b.endsAt ? new Date(b.endsAt) : null,
      all_day: b.allDay, location: b.location.trim(), status: b.status, description: b.description.trim(), leader_notes: b.leaderNotes.trim(),
      cost_youth_cents: b.costYouthCents, cost_leader_cents: b.costLeaderCents, signups_open: b.signupsOpen, requirement_ids: [...new Set(b.requirementIds)],
      nights: b.nights ?? 0, hikes: b.hikes ?? 0, service_hours: Math.round((b.serviceHours ?? 0) * 10) / 10,
      // The plan is left as it is when a caller does not send it.
      ...(b.leadersOnly !== undefined ? { leaders_only: b.leadersOnly } : {}),
      ...(b.guestsAllowed !== undefined ? { guests_allowed: b.guestsAllowed } : {}),
      ...(b.costGuestCents !== undefined ? { cost_guest_cents: b.costGuestCents } : {}),
      ...(b.noAttendance !== undefined ? { no_attendance: b.noAttendance } : {}),
      ...(b.firstAiders !== undefined ? { first_aiders: b.firstAiders.trim() } : {}), ...(b.hospital !== undefined ? { hospital: b.hospital.trim() } : {}),
      ...(b.meetingPoint !== undefined ? { meeting_point: b.meetingPoint.trim() } : {}),
      ...(b.pin !== undefined ? { pin_lat: b.pin?.lat ?? null, pin_lon: b.pin?.lon ?? null } : {}),
      ...(b.route !== undefined ? { route: b.route ? JSON.stringify(b.route) : null } : {}),
      ...(b.evacuation !== undefined ? { evacuation: b.evacuation.trim() } : {}), ...(b.emergencyDriver !== undefined ? { emergency_driver: b.emergencyDriver.trim() } : {}),
      ...(b.equipment !== undefined ? { equipment: b.equipment.trim() } : {}),
      ...(b.risks ? { risks: JSON.stringify(b.risks.map((r) => ({ risk: r.risk.trim(), plan: r.plan.trim(), lead: r.lead.trim() })).filter((r) => r.risk)) } : {}),
      ...(b.areas ? { areas: [...new Set(b.areas)] } : {}), ...(b.ledBy !== undefined ? { led_by: b.ledBy } : {}),
      ...(b.lead !== undefined ? { lead: b.lead.trim() } : {}), ...(b.aims !== undefined ? { aims: b.aims.trim() } : {}),
    })
    const badTimes = (b: EventInput) => !!b.endsAt && new Date(b.endsAt) < new Date(b.startsAt)

    app.post('/api/events', { schema: { body: EventInput, response: { 201: Type.Object({ id: Type.Integer() }), 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      if (badTimes(req.body)) return reply.code(400).send({ error: 'it ends before it starts' })
      if (!(EVENT_KINDS as readonly string[]).includes(req.body.kind.trim())) return reply.code(400).send({ error: 'Choose a type from the list.' })
      const { id } = await db.insertInto('event').values({ ...columns(req.body), section_id: sectionOf(req.me!), sections: [sectionOf(req.me!)] }).returning('id').executeTakeFirstOrThrow()
      await audit(db, req.me!, 'event added', { event: id, title: req.body.title })
      return reply.code(201).send({ id })
    })

    // The emergency response plan has a page of its own: saving it touches nothing else of the event.
    app.put('/api/events/:id/plan', { schema: { params: Id, body: EventPlanInput, response: { 200: Type.Object({ id: Type.Integer() }), 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      const b = req.body
      const row = await db.updateTable('event').set({
        first_aiders: b.firstAiders.trim(), hospital: b.hospital.trim(), meeting_point: b.meetingPoint.trim(), pin_lat: b.pin?.lat ?? null, pin_lon: b.pin?.lon ?? null,
        evacuation: b.evacuation.trim(), emergency_driver: b.emergencyDriver.trim(), equipment: b.equipment.trim(),
        risks: JSON.stringify(b.risks.map((r) => ({ risk: r.risk.trim(), plan: r.plan.trim(), lead: r.lead.trim() })).filter((r) => r.risk)), updated_at: new Date(),
        // A route belongs to its pin: without a pin there is none.
        ...(b.pin === null ? { route: null } : b.route !== undefined ? { route: b.route ? JSON.stringify(b.route) : null } : {}),
      }).where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such event' })
      await audit(db, req.me!, 'emergency plan changed', { event: row.id })
      return { id: row.id }
    })

    app.put('/api/events/:id', { schema: { params: Id, body: EventInput, response: { 200: Type.Object({ id: Type.Integer() }), 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      if (badTimes(req.body)) return reply.code(400).send({ error: 'it ends before it starts' })
      // The type comes from the list; an older event may keep the one it has.
      if (!(EVENT_KINDS as readonly string[]).includes(req.body.kind.trim()) && (await db.selectFrom('event').select('kind').where('id', '=', req.params.id).executeTakeFirst())?.kind !== req.body.kind.trim())
        return reply.code(400).send({ error: 'Choose a type from the list.' })
      // Someone who cannot see the leader notes gets them blank in the form: saving must not wipe them.
      const { leader_notes, ...rest } = columns(req.body)
      const row = await db.updateTable('event').set({ ...rest, ...(seesRoster(req.me!) ? { leader_notes } : {}), updated_at: new Date() }).where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such event' })
      await syncEventCounts(db, row.id)
      await audit(db, req.me!, 'event changed', { event: row.id })
      return { id: row.id }
    })

    app.delete('/api/events/:id', { schema: { params: Id, response: { 204: Type.Null(), 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      // Removing an event would take its records with it; one that has any is cancelled instead.
      const id = req.params.id
      const has = async (table: 'consent_form' | 'payment' | 'event_attendance') => !!(await db.selectFrom(table).select('event_id').where('event_id', '=', id).limit(1).executeTakeFirst())
      const form = await db.selectFrom('activity_form').select('status').where('event_id', '=', id).executeTakeFirst()
      if ((form && form.status !== 'draft') || (await has('consent_form')) || (await has('payment')) || (await has('event_attendance')))
        return reply.code(409).send({ error: 'This event has attendance, payments or forms on record. Cancel it instead of removing it.' })
      const gone = await db.deleteFrom('event').where('id', '=', req.params.id).returning('title').executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such event' })
      await audit(db, req.me!, 'event removed', { event: req.params.id, title: gone.title })
      return reply.code(204).send(null)
    })

    // A family answers for its own youth; a leader who sees the roster for anyone.
    app.put('/api/events/:id/answers/:memberId', {
      schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }), memberId: Type.Integer({ minimum: 1 }) }), body: AnswerInput, response: { 204: Type.Null(), 403: Problem, 404: Problem, 409: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, memberId } = req.params
      const e = await db.selectFrom('event').select(['signups_open', 'status', 'guests_allowed', 'no_attendance', 'leaders_only', 'sections']).where('id', '=', id).executeTakeFirst()
      if (!e) return reply.code(404).send({ error: 'no such event' })
      // A leaders-only event is not a youth's to come to: no answer is kept for one.
      if (e.leaders_only && req.body.answer !== null && (await db.selectFrom('member').select('kind').where('id', '=', memberId).executeTakeFirst())?.kind === 'youth') return reply.code(409).send({ error: 'This event is for leaders only.' })
      const leader = seesRoster(me)
      if (!leader && !(await ownMemberIds(db, me)).has(memberId)) return reply.code(404).send({ error: 'no such member' })
      // A leader answers for the youth of their own sections and of the event's; adults come to each other's events.
      if (leader && !(await membersWithin(db, me, [memberId], e.sections, true)).length) return reply.code(404).send({ error: 'no such member' })
      if (!leader && (!e.signups_open || e.no_attendance || e.status === 'cancelled')) return reply.code(409).send({ error: 'sign-ups are closed' })
      if (!leader && (req.body.guests ?? 0) > 0 && !e.guests_allowed) return reply.code(409).send({ error: 'This event is not open to guests.' })
      if (req.body.answer === null) {
        await db.deleteFrom('event_signup').where('event_id', '=', id).where('member_id', '=', memberId).execute()
      } else {
        // Guests are kept as they were when the answer does not say: a changed answer must not drop them (and their charge).
        const values = { answer: req.body.answer, ...(req.body.guests !== undefined ? { guests: req.body.guests } : {}), at: new Date(), recorded_by: me.name, st_status: null, source: 'tracker' as const }
        await db.insertInto('event_signup').values({ event_id: id, member_id: memberId, ...values })
          .onConflict((oc) => oc.columns(['event_id', 'member_id']).doUpdateSet(values)).execute()
      }
      await audit(db, me, 'event answer', { event: id, member: memberId, answer: req.body.answer })
      return reply.code(204).send(null)
    })

    // Review. The troop's: a leader types it after the debrief. A scout's: their own, once they came.
    app.put('/api/events/:id/review', { schema: { params: Id, body: TroopReviewInput, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send({ error: 'not allowed' })
      const text = req.body.text.trim()
      const row = await db.updateTable('event').set({ review: text, review_by: text ? me.name : '', review_at: text ? new Date() : null, updated_at: new Date() }).where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such event' })
      await audit(db, me, 'event reviewed', { event: row.id })
      return reply.code(204).send(null)
    })

    app.put('/api/events/:id/reviews/:memberId', {
      schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }), memberId: Type.Integer({ minimum: 1 }) }), body: ScoutReviewInput, response: { 204: Type.Null(), 404: Problem, 409: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, memberId } = req.params
      if (!(await ownMemberIds(db, me)).has(memberId)) return reply.code(404).send({ error: 'no such member' })
      const came = await db.selectFrom('event_attendance').innerJoin('event', 'event.id', 'event_attendance.event_id').select('event.starts_at')
        .where('event_id', '=', id).where('member_id', '=', memberId).executeTakeFirst()
      if (!came || came.starts_at > new Date()) return reply.code(409).send({ error: 'A review is for those who came.' })
      const values = { rating: req.body.rating, went_well: req.body.wentWell.trim(), change: req.body.change.trim(), at: new Date(), recorded_by: me.name }
      await db.insertInto('event_review').values({ event_id: id, member_id: memberId, ...values }).onConflict((oc) => oc.columns(['event_id', 'member_id']).doUpdateSet(values)).execute()
      await audit(db, me, 'scout review', { event: id, member: memberId, rating: req.body.rating })
      return reply.code(204).send(null)
    })

    // Attendance: the whole list of who came, as the leader ticked it.
    app.put('/api/events/:id/attendance', {
      schema: { params: Id, body: AttendanceInput, response: { 204: Type.Null(), 403: Problem, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send({ error: 'not allowed' })
      const held = await db.selectFrom('event').select('sections').where('id', '=', req.params.id).executeTakeFirst()
      if (!held) return reply.code(404).send({ error: 'no such event' })
      const ids = await membersWithin(db, me, [...new Set(req.body.memberIds)], held.sections, true)
      await db.transaction().execute(async (tx) => {
        await tx.deleteFrom('event_attendance').where('event_id', '=', req.params.id).execute()
        if (ids.length) {
          const known = (await tx.selectFrom('member').select('id').where('id', 'in', ids).execute()).map((m) => m.id)
          if (known.length) await tx.insertInto('event_attendance').values(known.map((member_id) => ({ event_id: req.params.id, member_id, source: 'tracker' as const }))).execute()
        }
        await syncEventCounts(tx, req.params.id)
      })
      await audit(db, me, 'attendance taken', { event: req.params.id, count: ids.length })
      return reply.code(204).send(null)
    })

    /** Who to show when taking attendance: active youth and leaders, plus anyone already marked. */
    app.get('/api/events/:id/roll', {
      schema: { params: Id, response: { 200: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), lastName: Type.String(), kind: Type.String(), answer: Type.Union([Type.Null(), Type.String()]), attended: Type.Boolean() })), 403: Problem } },
    }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      const event = await db.selectFrom('event').select(['leaders_only', 'sections']).where('id', '=', req.params.id).executeTakeFirst()
      const leadersOnly = !!event?.leaders_only
      // The roll is of the sections whose event it is.
      const theirs = inSection(db, event?.sections.length ? event.sections : [sectionOf(req.me!)])
      const rows = await db.selectFrom('member')
        .leftJoin('event_signup', (j) => j.onRef('event_signup.member_id', '=', 'member.id').on('event_signup.event_id', '=', req.params.id))
        .leftJoin('event_attendance', (j) => j.onRef('event_attendance.member_id', '=', 'member.id').on('event_attendance.event_id', '=', req.params.id))
        .select(['member.id', 'member.first_name', 'member.last_name', 'member.kind', 'event_signup.answer', 'event_attendance.member_id as came'])
        .where((eb) => eb.or([
          // A leaders-only event: the leaders, and the commissioner and committee; otherwise the youth and the leaders.
          leadersOnly
            ? eb.and([eb('member.status', '=', 'active'), eb.or([eb.and([eb('member.kind', '=', 'leader'), theirs(eb as never)]), eb('member.id', 'in', db.selectFrom('person').select('member_id').where('role', 'in', ['commissioner', 'committee']).where('active', '=', true).where('member_id', 'is not', null) as never)])])
            : eb.and([eb('member.status', '=', 'active'), eb('member.kind', 'in', ['youth', 'leader']), theirs(eb as never)]),
          eb('event_attendance.member_id', 'is not', null),
        ]))
        .orderBy('member.kind', 'desc').orderBy('member.last_name').orderBy('member.first_name').execute()
      return rows.map((r) => ({ memberId: r.id, firstName: r.first_name, lastName: r.last_name, kind: r.kind, answer: r.answer ?? null, attended: r.came !== null }))
    })

    // Bulk sign-off: the event's requirements for the youth who were there,
    // dated the day it started. Sign-offs already there are left as they are;
    // a "ready for review" becomes a sign-off. Requirements that complete by a
    // tally (nights, hours) are not signed off here.
    const eventDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
    const eventRequirements = async (ids: string[]) =>
      ids.length
        ? db.selectFrom('requirement').innerJoin('badge', 'badge.id', 'requirement.badge_id')
            .select(['requirement.id', 'requirement.badge_id', 'requirement.code', 'requirement.text', 'requirement.counts', 'requirement.auto_logic', 'badge.name'])
            .where('requirement.id', 'in', ids).orderBy('badge.name').orderBy('requirement.position').execute()
        : []

    app.get('/api/events/:id/signoffs', { schema: { params: Id, response: { 200: EventSignoffs, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!signsOff(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      const e = await db.selectFrom('event').select('requirement_ids').where('id', '=', req.params.id).executeTakeFirst()
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const reqs = (await eventRequirements(e.requirement_ids)).filter((r) => r.counts)
      const done = reqs.length
        ? await db.selectFrom('requirement_mark').innerJoin('event_attendance', 'event_attendance.member_id', 'requirement_mark.member_id')
            .select(['requirement_mark.member_id', 'requirement_mark.requirement_id'])
            .where('event_attendance.event_id', '=', req.params.id).where('requirement_mark.state', '=', 'done')
            .where('requirement_mark.requirement_id', 'in', reqs.map((r) => r.id)).execute()
        : []
      return {
        requirements: reqs.map((r) => ({ id: r.id, badgeId: r.badge_id, badgeName: r.name, code: r.code, text: r.text, tally: /^tally:/.test(r.auto_logic) })),
        done: done.map((d) => [d.member_id, d.requirement_id] as [number, string]),
      }
    })

    app.post('/api/events/:id/signoffs', {
      schema: { params: Id, body: EventSignoffInput, response: { 200: Type.Object({ signed: Type.Integer(), already: Type.Integer() }), 400: Problem, 403: Problem, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      if (!signsOff(me)) return reply.code(403).send({ error: 'not allowed' })
      const e = await db.selectFrom('event').select(['id', 'starts_at', 'requirement_ids', 'sections']).where('id', '=', req.params.id).executeTakeFirst()
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const allowed = new Set((await eventRequirements(e.requirement_ids)).filter((r) => r.counts && !/^tally:/.test(r.auto_logic)).map((r) => r.id))
      const requirementIds = [...new Set(req.body.requirementIds)]
      if (requirementIds.some((r) => !allowed.has(r))) return reply.code(400).send({ error: 'not part of this event' })
      const memberIds = await membersWithin(db, me, [...new Set(req.body.memberIds)], e.sections)
      const at = noonOn(eventDay(e.starts_at))
      let signed = 0
      let already = 0
      await db.transaction().execute(async (tx) => {
        const existing = await tx.selectFrom('requirement_mark').select(['member_id', 'requirement_id']).where('state', '=', 'done')
          .where('member_id', 'in', memberIds).where('requirement_id', 'in', requirementIds).execute()
        const have = new Set(existing.map((x) => `${x.member_id} ${x.requirement_id}`))
        for (const member_id of memberIds)
          for (const requirement_id of requirementIds) {
            if (have.has(`${member_id} ${requirement_id}`)) { already++; continue }
            const values = { state: 'done' as const, at, recorded_by: me.name, recorded_by_person: me.id, notes: req.body.notes.trim(), st_outing_id: null, event_id: e.id, source: 'tracker' as const }
            await tx.insertInto('requirement_mark').values({ member_id, requirement_id, ...values })
              .onConflict((oc) => oc.columns(['member_id', 'requirement_id']).doUpdateSet(values)).execute()
            signed++
          }
      })
      await audit(db, me, 'event sign-off', { event: e.id, requirements: requirementIds, members: memberIds, signed })
      return { signed, already }
    })
  }
}
