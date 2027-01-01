import { randomUUID } from 'node:crypto'
// The calendar: every event for everyone signed in; leaders who see the
// roster get everyone's answers and attendance, a family its own youth's.
import type { FastifyPluginAsync } from 'fastify'
import { firstAidersGoing } from './reports.js'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely, type Selectable } from 'kysely'
import { EVENT_KINDS, Birthday, AnswerInput, AttendanceInput, HereInput, RollEvent, RollNow, EventDetail, EventInput, EventKindDefault, EventKindDefaultInput, EventShareInput, EventSignoffInput, looksLikeEmail, type SectionCost, EventSignoffs, EventSummary, Problem, ScoutReviewInput, TroopReviewInput, approves, type Me, EventPlanInput, REPEAT_MAX } from 'shared'
import { calendarIcs, eventIcs, icsName, plain } from '../ics.js'
import { whenWhere } from '../reminders.js'
import type { Database, EventTable } from '../db.js'
import { audit, eventSections, has, inSection, membersWithin, onCalendars, ownMemberIds, schedules, sectionOf, seesLeaderEvents, seesRoster, signsOff, takesRoll } from '../rules.js'
import { noonOn } from './signoff.js'
import { syncEventCounts } from '../counters.js'
import { daysLater, wall, dayAt } from '../wallclock.js'
import { emailOut, planOf } from '../sender.js'

const iso = (d: Date | null) => (d ? d.toISOString() : null)

export function eventRoutes(db: Kysely<Database>, publicUrl = '', mode: 'off' | 'test' = 'off', kick: () => void = () => {}): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()

    /** A family's youth, with their answers and attendance for these events. */
    async function mine(me: Me, eventIds: number[]) {
      const own = [...(await ownMemberIds(db, me))]
      const result = new Map<number, { memberId: number; firstName: string; answer: 'yes' | 'no' | 'maybe' | null; guests: number; attended: boolean }[]>()
      if (!eventIds.length) return result
      // Their youth, and themself when they are a leader or on the roster for the group. A leaders-only event is not a youth's to answer.
      const everyone = await db.selectFrom('member').select(['id', 'first_name', 'kind', 'section_id']).where('id', 'in', own.length ? own : [0]).where('kind', 'in', ['youth', 'leader', 'other', 'parent']).orderBy('kind').orderBy('first_name').execute()
      const facts = await db.selectFrom('event').select(['id', 'leaders_only', 'adults_only', 'sections']).where('id', 'in', eventIds).execute()
      const adultsOnly = new Set(facts.filter((x) => x.leaders_only || x.adults_only).map((x) => x.id))
      // An event for adults asks each adult for themself: a parent's own record, or a place for one not yet made (memberId 0).
      const forAdults = new Set(facts.filter((x) => x.adults_only).map((x) => x.id))
      const noRecord = me.role !== 'youth' && !everyone.some((m) => m.kind !== 'youth')
      if (!everyone.length && !(noRecord && forAdults.size)) return result
      // A youth is asked about the events of their own section.
      const forSection = new Map(facts.map((x) => [x.id, x.sections]))
      const members = everyone
      const ids = members.map((m) => m.id)
      const signups = ids.length ? await db.selectFrom('event_signup').select(['event_id', 'member_id', 'answer', 'guests']).where('event_id', 'in', eventIds).where('member_id', 'in', ids).execute() : []
      const came = ids.length ? await db.selectFrom('event_attendance').select(['event_id', 'member_id']).where('event_id', 'in', eventIds).where('member_id', 'in', ids).execute() : []
      for (const e of eventIds)
        result.set(e, [...members.filter((m) => m.kind === 'youth' ? !adultsOnly.has(e) && (forSection.get(e) ?? []).includes(m.section_id) : m.kind === 'parent' ? forAdults.has(e) : true).map((m) => ({
          memberId: m.id, firstName: m.first_name,
          answer: signups.find((s) => s.event_id === e && s.member_id === m.id)?.answer ?? null,
          guests: signups.find((s) => s.event_id === e && s.member_id === m.id)?.guests ?? 0,
          attended: came.some((a) => a.event_id === e && a.member_id === m.id),
        })), ...(noRecord && forAdults.has(e) ? [{ memberId: 0, firstName: me.name.trim().split(/\s+/)[0] || 'Me', answer: null, guests: 0, attended: false }] : [])])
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

    /** The sections an event is for: the one running it first, then the others asked for that there are. */
    async function forSections(owner: number, also: number[]) {
      const known = new Set((await db.selectFrom('section').select('id').execute()).map((s) => s.id))
      return [owner, ...[...new Set(also)].filter((s) => s !== owner && known.has(s))]
    }
    /** What the event costs its other sections, where that differs: only for sections it is for. */
    async function keepCosts(eventId: number, sections: number[], costs: SectionCost[]) {
      await db.deleteFrom('event_section_cost').where('event_id', '=', eventId).execute()
      const rows = costs.filter((c) => sections.slice(1).includes(c.sectionId))
      if (rows.length) await db.insertInto('event_section_cost').values(rows.map((c) => ({ event_id: eventId, section_id: c.sectionId, youth_cents: c.youthCents, leader_cents: c.leaderCents }))).onConflict((oc) => oc.doNothing()).execute()
    }
    /** Whether the event is this person's to change: it is run by one of their sections. Those who see every section may change any. */
    const runs = (me: Me, e: { section_id: number | null }) => has(me, 'administer') || approves(me.role) || e.section_id === null || !me.sections?.length || me.sections.some((s) => s.id === e.section_id)
    const notTheirs = { error: 'Another section runs this event. Ask its Scouters to change it.' }

    const summary = (e: Selectable<EventTable>) => ({
      id: e.id, title: e.title, kind: e.kind, startsAt: iso(e.starts_at)!, endsAt: iso(e.ends_at), allDay: e.all_day, location: e.location, status: e.status, leadersOnly: e.leaders_only, adultsOnly: e.adults_only,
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
      if (me.role === 'youth') q = q.where('adults_only', '=', false)
      if (req.query.from) q = q.where('starts_at', '>=', dayAt(req.query.from))
      if (req.query.to) q = q.where('starts_at', '<', dayAt(req.query.to))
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
          .select(['member.id', 'member.first_name', 'member.last_name', 'member.kind', 'event_signup.answer', 'event_signup.guests', 'event_attendance.member_id as came', 'event_attendance.arrived_at', 'event_attendance.left_at'])
          .where((eb) => eb.or([eb('event_signup.member_id', 'is not', null), eb('event_attendance.member_id', 'is not', null)]))
          .orderBy('member.kind', 'desc').orderBy('member.last_name').orderBy('member.first_name').execute()
        people = rows.filter((r) => !((e.leaders_only || e.adults_only) && r.kind === 'youth')).map((r) => ({ memberId: r.id, firstName: r.first_name, lastName: r.last_name, kind: r.kind, answer: r.answer ?? null, guests: r.guests ?? 0, attended: r.came !== null, arrivedAt: iso(r.arrived_at), leftAt: iso(r.left_at) }))
      }
      return {
        ...summary(e),
        counts: leader ? ((await counts([e.id])).get(e.id) ?? null) : null,
        mine: (await mine(me, [e.id])).get(e.id) ?? [],
        description: e.description,
        leaderNotes: leader || has(me, 'administer') ? e.leader_notes : null,
        costYouthCents: e.cost_youth_cents,
        costLeaderCents: e.cost_leader_cents,
        forSections: await (async () => {
          const names = new Map((await db.selectFrom('section').select(['id', 'name']).execute()).map((s) => [s.id, s.name]))
          return summary(e).sections.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : []))
        })(),
        sectionCosts: (await db.selectFrom('event_section_cost').selectAll().where('event_id', '=', e.id).where('section_id', 'in', e.sections.length ? e.sections : [0]).orderBy('section_id').execute()).map((c) => ({ sectionId: c.section_id, youthCents: c.youth_cents, leaderCents: c.leader_cents })),
        guestsAllowed: e.guests_allowed, costGuestCents: e.cost_guest_cents, noAttendance: e.no_attendance, riskTier: e.risk_tier,
        reminders: schedules(me) || leader ? { askAgainDays: e.ask_again_days, remindGoing: e.remind_going, askedAgainAt: iso(e.asked_again_at), remindedAt: iso(e.reminded_at) } : null,
        firstAiders: e.first_aiders, hospital: e.hospital, meetingPoint: e.meeting_point,
        firstAidersGoing: schedules(me) ? await firstAidersGoing(db, e.id) : '',
        pin: e.pin_lat !== null && e.pin_lon !== null ? { lat: e.pin_lat, lon: e.pin_lon } : null,
        route: schedules(me) ? e.route : null,
        evacuation: e.evacuation, emergencyDriver: e.emergency_driver, equipment: e.equipment, risks: e.risks,
        signupsOpen: e.signups_open,
        campBlocks: camp.filter((c) => c.status === 'agreed').length, campSuggested: camp.filter((c) => c.status === 'suggested').length,
        may: {
          edit: schedules(me) && runs(me, e),
          attendance: schedules(me) && !e.no_attendance,
          door: takesRoll(me) && !e.no_attendance && e.status !== 'cancelled',
          signOff: signsOff(me) && e.requirement_ids.length > 0,
          review: leader && e.starts_at < new Date(),
          answer: e.signups_open && !e.no_attendance && e.status !== 'cancelled' && (seesRoster(me) || (await ownMemberIds(db, me)).size > 0),
        },
        requirements: requirements.map((r) => ({ id: r.id, badgeId: r.badge_id, badgeName: r.name, code: r.code })),
        nights: e.nights, hikes: e.hikes, serviceHours: Number(e.service_hours),
        ...(e.series_id ? { series: { later: Number((await db.selectFrom('event').select((eb) => eb.fn.countAll<string>().as('n')).where('series_id', '=', e.series_id).where('starts_at', '>', e.starts_at).executeTakeFirstOrThrow()).n) } } : {}),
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

    // The badge work each type of event usually covers, in the section in view. Requirements since removed are left out.
    async function kindDefaults(section: number) {
      const rows = await db.selectFrom('event_kind_default').selectAll().where('section_id', '=', section).orderBy('kind').execute()
      const ids = [...new Set(rows.flatMap((r) => r.requirement_ids))]
      const known = new Map((ids.length ? await db.selectFrom('requirement').select(['id', 'badge_id']).where('id', 'in', ids).execute() : []).map((r) => [r.id, r.badge_id]))
      return rows.map((r) => ({ kind: r.kind, requirements: r.requirement_ids.flatMap((id) => (known.has(id) ? [{ id, badgeId: known.get(id)! }] : [])) })).filter((r) => r.requirements.length)
    }
    app.get('/api/event-defaults', { schema: { response: { 200: Type.Array(EventKindDefault), 403: Problem } } }, async (req, reply) =>
      schedules(req.me!) ? kindDefaults(sectionOf(req.me!)) : reply.code(403).send({ error: 'not allowed' }))
    // Set by a Senior Scouter: what is ticked now becomes what every new event of the type starts with. None ticked clears it.
    app.put('/api/event-defaults', { schema: { body: EventKindDefaultInput, response: { 200: Type.Array(EventKindDefault), 400: Problem, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me) || !(has(me, 'senior') || has(me, 'administer'))) return reply.code(403).send({ error: 'not allowed' })
      const kind = req.body.kind.trim()
      if (!(EVENT_KINDS as readonly string[]).includes(kind)) return reply.code(400).send({ error: 'Choose a type from the list.' })
      const section = sectionOf(me), requirement_ids = req.body.requirementIds
      if (requirement_ids.length) await db.insertInto('event_kind_default').values({ section_id: section, kind, requirement_ids }).onConflict((oc) => oc.columns(['section_id', 'kind']).doUpdateSet({ requirement_ids })).execute()
      else await db.deleteFrom('event_kind_default').where('section_id', '=', section).where('kind', '=', kind).execute()
      await audit(db, me, 'event type defaults changed', { kind, requirements: requirement_ids.length })
      return kindDefaults(section)
    })

    // Every section of the group, by name: to choose which ones an event is also for.
    app.get('/api/sections', { schema: { response: { 200: Type.Array(Type.Object({ id: Type.Integer(), name: Type.String() })), 403: Problem } } }, async (req, reply) =>
      schedules(req.me!) ? db.selectFrom('section').select(['id', 'name']).orderBy('position').execute() : reply.code(403).send({ error: 'not allowed' }))

    // The whole calendar as one file to bring into a phone's or a computer's calendar: what this person sees on the
    // calendar page, from a month ago onwards. It is a copy made now; fetching it again and importing updates it.
    app.get('/api/calendar.ics', { schema: { querystring: Type.Object({ all: Type.Optional(Type.Boolean()) }) } }, async (req, reply) => {
      const me = req.me!
      let q = db.selectFrom('event').selectAll().where(onCalendars(req.query.all && me.sections?.length ? me.sections.map((x) => x.id) : eventSections(me)))
        .where('starts_at', '>=', new Date(Date.now() - 30 * 86400000)).orderBy('starts_at').limit(1000)
      if (!seesLeaderEvents(me)) q = q.where('leaders_only', '=', false)
      if (me.role === 'youth') q = q.where('adults_only', '=', false)
      const events = await q.execute()
      return reply.header('content-type', 'text/calendar; charset=utf-8').header('content-disposition', 'attachment; filename="scouts-calendar.ics"')
        .send(calendarIcs(events, publicUrl.replace(/^https?:\/\//, ''), (id) => (publicUrl ? `${publicUrl}/events/${id}` : ''), 'Scouts'))
    })

    // The event as a calendar file, for anyone signed in.
    app.get('/api/events/:id/calendar.ics', { schema: { params: Id } }, async (req, reply) => {
      const e = await db.selectFrom('event').selectAll().where('id', '=', req.params.id).executeTakeFirst()
      if (!e) return reply.code(404).send({ error: 'no such event' })
      return reply.header('content-type', 'text/calendar; charset=utf-8').header('content-disposition', `attachment; filename="${icsName(e.title)}"`)
        .send(eventIcs(e, publicUrl.replace(/^https?:\/\//, ''), publicUrl ? `${publicUrl}/events/${e.id}` : ''))
    })
    // Telling someone outside the group about an event, by email: what, when and where, with the calendar file.
    // Nothing about who is going, no Scouter notes, and no link into the tracker (they could not open it).
    app.post('/api/events/:id/share', { schema: { params: Id, body: EventShareInput, response: { 200: Type.Object({ sent: Type.Array(Type.String()), held: Type.Array(Type.String()) }), 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send({ error: 'not allowed' })
      const e = await db.selectFrom('event').selectAll().where('id', '=', req.params.id).executeTakeFirst()
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const to = [...new Set(req.body.emails.map((x) => x.trim().toLowerCase()))]
      const bad = to.find((x) => !looksLikeEmail(x))
      if (bad) return reply.code(400).send({ error: `“${bad}” does not look like an email address.` })
      // While email goes to the pilot list only, an address that is not on it would be kept back: say so instead.
      const plan = await planOf(db)
      const open = (x: string) => mode === 'test' || plan.email === 'everyone' || (plan.email === 'pilot' && plan.emailPilot.includes(x))
      const sent = to.filter(open), held = to.filter((x) => !open(x))
      const note = req.body.note.trim(), about = plain(e.description)
      const body = [`${me.name} is sharing a Scouts event with you.`, ...(note ? [note] : []), `${e.title}${e.status === 'cancelled' ? ' (cancelled)' : e.status === 'tentative' ? ' (not yet confirmed)' : ''}\n${whenWhere(e)}`, ...(about ? [about] : []),
        ...(e.pin_lat !== null && e.pin_lon !== null ? [`Map: https://www.openstreetmap.org/?mlat=${e.pin_lat}&mlon=${e.pin_lon}#map=15/${e.pin_lat}/${e.pin_lon}`] : []),
        `The attached file adds it to your calendar. To ask about it, write to ${me.name} at ${me.email}.`].join('\n\n')
      if (sent.length && !(await emailOut(db, mode, sent, `${e.title}: ${whenWhere(e)}`, body, { name: icsName(e.title), text: eventIcs(e, publicUrl.replace(/^https?:\/\//, ''), '') })))
        return reply.code(409).send({ error: 'Email is not switched on, so nothing was sent.' })
      if (sent.length) { kick(); await audit(db, me, 'event shared by email', { event: e.id, people: sent.length }) }
      return { sent, held }
    })
    const columns = (b: EventInput) => ({
      title: b.title.trim(), kind: b.kind.trim(), starts_at: new Date(b.startsAt), ends_at: b.endsAt ? new Date(b.endsAt) : null,
      all_day: b.allDay, location: b.location.trim(), status: b.status, description: b.description.trim(), leader_notes: b.leaderNotes.trim(),
      cost_youth_cents: b.costYouthCents, cost_leader_cents: b.costLeaderCents, signups_open: b.signupsOpen, requirement_ids: [...new Set(b.requirementIds)],
      nights: b.nights ?? 0, hikes: b.hikes ?? 0, service_hours: Math.round((b.serviceHours ?? 0) * 10) / 10,
      // The plan is left as it is when a caller does not send it.
      ...(b.leadersOnly !== undefined ? { leaders_only: b.leadersOnly } : {}),
      ...(b.adultsOnly !== undefined ? { adults_only: b.adultsOnly && !b.leadersOnly } : {}),
      ...(b.guestsAllowed !== undefined ? { guests_allowed: b.guestsAllowed } : {}),
      ...(b.costGuestCents !== undefined ? { cost_guest_cents: b.costGuestCents } : {}),
      ...(b.noAttendance !== undefined ? { no_attendance: b.noAttendance } : {}),
      ...(b.riskTier !== undefined ? { risk_tier: b.riskTier } : {}),
      ...(b.askAgainDays !== undefined ? { ask_again_days: b.askAgainDays } : {}), ...(b.remindGoing !== undefined ? { remind_going: b.remindGoing } : {}),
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

    // Repeating: the same time of day in Toronto, whatever the clocks do in between.
    const Scope = Type.Object({ scope: Type.Optional(Type.Union([Type.Literal('one'), Type.Literal('following')])) })
    /** The events of the same series that come after this one. */
    const laterInSeries = (e: { id: number; series_id: string | null; starts_at: Date }) => db.selectFrom('event').selectAll().where('series_id', '=', e.series_id ?? '00000000-0000-0000-0000-000000000000').where('starts_at', '>', e.starts_at).where('id', '<>', e.id).orderBy('starts_at').execute()

    app.post('/api/events', { schema: { body: EventInput, response: { 201: Type.Object({ id: Type.Integer(), made: Type.Integer() }), 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      if (badTimes(req.body)) return reply.code(400).send({ error: 'it ends before it starts' })
      if (!(EVENT_KINDS as readonly string[]).includes(req.body.kind.trim())) return reply.code(400).send({ error: 'Choose a type from the list.' })
      const first = { ...columns(req.body), section_id: sectionOf(req.me!), sections: await forSections(sectionOf(req.me!), req.body.alsoSections ?? []) }
      const costs = req.body.sectionCosts ?? []
      const repeat = req.body.repeat
      if (!repeat) {
        const { id } = await db.insertInto('event').values(first).returning('id').executeTakeFirstOrThrow()
        await keepCosts(id, first.sections, costs)
        await audit(db, req.me!, 'event added', { event: id, title: req.body.title })
        return reply.code(201).send({ id, made: 1 })
      }
      const last = new Date(`${repeat.until}T23:59:59Z`).getTime()
      const all = [first]
      for (let n = 1; all.length <= REPEAT_MAX; n++) {
        const starts_at = daysLater(first.starts_at, n * repeat.weeks * 7)
        if (wall(starts_at) > last) break
        all.push({ ...first, starts_at, ends_at: first.ends_at ? daysLater(first.ends_at, n * repeat.weeks * 7) : null })
      }
      if (all.length > REPEAT_MAX) return reply.code(400).send({ error: `That would make more than ${REPEAT_MAX} events. Choose an earlier last day.` })
      if (all.length < 2) return reply.code(400).send({ error: 'The last day is before the second one would be. Choose a later last day.' })
      const series_id = randomUUID()
      const made = await db.insertInto('event').values(all.map((e) => ({ ...e, series_id }))).returning('id').execute()
      for (const m of made) await keepCosts(m.id, first.sections, costs)
      await audit(db, req.me!, 'events added', { event: made[0]!.id, title: req.body.title, repeats: made.length, everyWeeks: repeat.weeks, until: repeat.until })
      return reply.code(201).send({ id: made[0]!.id, made: made.length })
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

    app.put('/api/events/:id', { schema: { params: Id, querystring: Scope, body: EventInput, response: { 200: Type.Object({ id: Type.Integer() }), 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      if (badTimes(req.body)) return reply.code(400).send({ error: 'it ends before it starts' })
      // The type comes from the list; an older event may keep the one it has.
      if (!(EVENT_KINDS as readonly string[]).includes(req.body.kind.trim()) && (await db.selectFrom('event').select('kind').where('id', '=', req.params.id).executeTakeFirst())?.kind !== req.body.kind.trim())
        return reply.code(400).send({ error: 'Choose a type from the list.' })
      // Someone who cannot see the leader notes gets them blank in the form: saving must not wipe them.
      const { leader_notes, ...rest } = columns(req.body)
      const before = await db.selectFrom('event').select(['id', 'series_id', 'starts_at', 'section_id', 'sections']).where('id', '=', req.params.id).executeTakeFirst()
      if (!before) return reply.code(404).send({ error: 'no such event' })
      if (!runs(req.me!, before)) return reply.code(403).send(notTheirs)
      // Who it is for: the section running it stays, the others are as sent.
      const sections = req.body.alsoSections ? await forSections(before.section_id ?? before.sections[0] ?? sectionOf(req.me!), req.body.alsoSections) : before.sections
      const later = req.query.scope === 'following' ? await laterInSeries(before) : []
      // An event moved to another time is reminded about again.
      const again = rest.starts_at.getTime() !== before.starts_at.getTime() ? { asked_again_at: null, reminded_at: null } : {}
      const set = { ...rest, ...again, ...(seesRoster(req.me!) ? { leader_notes } : {}), sections, updated_at: new Date() }
      const row = await db.updateTable('event').set(set).where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such event' })
      // Its shifts move with it.
      const shifted = rest.starts_at.getTime() - before.starts_at.getTime()
      if (shifted) await db.updateTable('event_shift').set((eb) => ({ starts_at: sql<Date>`${eb.ref('starts_at')} + ${sql.val(shifted)} * interval '1 millisecond'`, ends_at: sql<Date>`${eb.ref('ends_at')} + ${sql.val(shifted)} * interval '1 millisecond'` })).where('event_id', '=', row.id).execute()
      if (req.body.sectionCosts) await keepCosts(row.id, sections, req.body.sectionCosts)
      // A place kept for a section the event is no longer for is open to all again.
      await db.updateTable('event_shift').set({ section_id: null }).where('event_id', '=', row.id).where('section_id', 'not in', sections.length ? sections : [0]).execute()
      await syncEventCounts(db, row.id)
      // The ones after it take the same change; each keeps its own day, moved by as much as this one was.
      const moved = rest.starts_at.getTime() - before.starts_at.getTime()
      const lasts = rest.ends_at ? rest.ends_at.getTime() - rest.starts_at.getTime() : null
      for (const e of later) {
        const starts_at = new Date(e.starts_at.getTime() + moved)
        await db.updateTable('event').set({ ...set, starts_at, ends_at: lasts === null ? null : new Date(starts_at.getTime() + lasts) }).where('id', '=', e.id).execute()
        if (req.body.sectionCosts) await keepCosts(e.id, sections, req.body.sectionCosts)
        await syncEventCounts(db, e.id)
      }
      await audit(db, req.me!, 'event changed', { event: row.id, ...(later.length ? { andLater: later.length } : {}) })
      return { id: row.id }
    })

    app.delete('/api/events/:id', { schema: { params: Id, querystring: Scope, response: { 204: Type.Null(), 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      // Removing an event would take its records with it; one that has any is cancelled instead.
      const id = req.params.id
      const kept = async (id: number) => {
        const has = async (table: 'consent_form' | 'payment' | 'event_attendance') => !!(await db.selectFrom(table).select('event_id').where('event_id', '=', id).limit(1).executeTakeFirst())
        const form = await db.selectFrom('activity_form').select('status').where('event_id', '=', id).executeTakeFirst()
        return (form && form.status !== 'draft') || (await has('consent_form')) || (await has('payment')) || (await has('event_attendance'))
      }
      if (await kept(id)) return reply.code(409).send({ error: 'This event has attendance, payments or forms on record. Cancel it instead of removing it.' })
      const before = await db.selectFrom('event').select(['id', 'series_id', 'starts_at', 'section_id']).where('id', '=', id).executeTakeFirst()
      if (!before) return reply.code(404).send({ error: 'no such event' })
      if (!runs(req.me!, before)) return reply.code(403).send(notTheirs)
      const later = req.query.scope === 'following' ? await laterInSeries(before) : []
      const gone = await db.deleteFrom('event').where('id', '=', req.params.id).returning('title').executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such event' })
      // The ones after it go too; one with records is cancelled and kept.
      let cancelled = 0
      for (const e of later) {
        if (await kept(e.id)) { await db.updateTable('event').set({ status: 'cancelled', updated_at: new Date() }).where('id', '=', e.id).execute(); cancelled++ }
        else await db.deleteFrom('event').where('id', '=', e.id).execute()
      }
      await audit(db, req.me!, 'event removed', { event: req.params.id, title: gone.title, ...(later.length ? { andLater: later.length - cancelled, cancelled } : {}) })
      return reply.code(204).send(null)
    })

    // A family answers for its own youth; a leader who sees the roster for anyone.
    app.put('/api/events/:id/answers/:memberId', {
      schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }), memberId: Type.Integer({ minimum: 1 }) }), body: AnswerInput, response: { 204: Type.Null(), 403: Problem, 404: Problem, 409: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      const { id, memberId } = req.params
      const e = await db.selectFrom('event').select(['signups_open', 'status', 'guests_allowed', 'no_attendance', 'leaders_only', 'adults_only', 'sections']).where('id', '=', id).executeTakeFirst()
      if (!e) return reply.code(404).send({ error: 'no such event' })
      // A leaders-only event is not a youth's to come to: no answer is kept for one.
      if ((e.leaders_only || e.adults_only) && req.body.answer !== null && (await db.selectFrom('member').select('kind').where('id', '=', memberId).executeTakeFirst())?.kind === 'youth') return reply.code(409).send({ error: e.leaders_only ? 'This event is for leaders only.' : 'This event is for adults.' })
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
        // Those still ticked keep their row, and with it their sign-in and sign-out times.
        const known = ids.length ? (await tx.selectFrom('member').select('id').where('id', 'in', ids).execute()).map((m) => m.id) : []
        let gone = tx.deleteFrom('event_attendance').where('event_id', '=', req.params.id)
        if (known.length) gone = gone.where('member_id', 'not in', known)
        await gone.execute()
        if (known.length) await tx.insertInto('event_attendance').values(known.map((member_id) => ({ event_id: req.params.id, member_id, source: 'tracker' as const }))).onConflict((oc) => oc.doNothing()).execute()
        await syncEventCounts(tx, req.params.id)
        // Saved as a whole on the event's page: the roll is done, and the card leaves the home page.
        await tx.updateTable('event').set({ roll_done_at: new Date() }).where('id', '=', req.params.id).execute()
      })
      await audit(db, me, 'attendance taken', { event: req.params.id, count: ids.length })
      return reply.code(204).send(null)
    })

    /** The roll of one event: those who said they are coming first, then the rest by small group, then the Scouters. */
    async function rollOf(ev: Pick<Selectable<EventTable>, 'id' | 'title' | 'starts_at' | 'ends_at' | 'leaders_only' | 'adults_only' | 'sections'>, me: Me) {
      const theirs = inSection(db, ev.sections.length ? ev.sections : [sectionOf(me)])
      const rows = await db.selectFrom('member')
        .leftJoin('event_signup', (j) => j.onRef('event_signup.member_id', '=', 'member.id').on('event_signup.event_id', '=', ev.id))
        .leftJoin('event_attendance', (j) => j.onRef('event_attendance.member_id', '=', 'member.id').on('event_attendance.event_id', '=', ev.id))
        .leftJoin('patrol', 'patrol.id', 'member.patrol_id')
        .select(['member.id', 'member.first_name', 'member.last_name', 'member.kind', 'patrol.name as patrol', 'event_signup.answer', 'event_attendance.member_id as came', 'event_attendance.arrived_at', 'event_attendance.left_at'])
        .where((eb) => eb.or([
          eb.and([eb('member.status', '=', 'active'), eb('member.kind', 'in', ev.leaders_only || ev.adults_only ? ['leader'] : ['youth', 'leader']), theirs(eb as never)]),
          eb('event_signup.answer', '=', 'yes'), eb('event_attendance.member_id', 'is not', null),
        ]))
        .orderBy('member.first_name').orderBy('member.last_name').execute()
      const groups = new Map<string, { memberId: number; name: string; here: boolean; arrivedAt: string | null; leftAt: string | null }[]>()
      const put = (title: string, r: (typeof rows)[number]) => { if (!groups.has(title)) groups.set(title, []); groups.get(title)!.push({ memberId: r.id, name: `${r.first_name} ${r.last_name}`.trim(), here: r.came !== null, arrivedAt: iso(r.arrived_at), leftAt: iso(r.left_at) }) }
      const youth = rows.filter((r) => r.kind === 'youth'), adults = rows.filter((r) => r.kind !== 'youth')
      for (const r of youth.filter((r) => r.answer === 'yes')) put('Said they are coming', r)
      const rest = youth.filter((r) => r.answer !== 'yes')
      for (const r of rest.filter((r) => r.patrol).sort((a, b) => a.patrol!.localeCompare(b.patrol!, undefined, { numeric: true }))) put(r.patrol!, r)
      for (const r of rest.filter((r) => !r.patrol)) put(groups.size ? 'Others' : 'Youth', r)
      for (const r of adults) put('Scouters', r)
      return { eventId: ev.id, title: ev.title, startsAt: ev.starts_at.toISOString(), endsAt: ev.ends_at?.toISOString() ?? null, groups: [...groups].map(([title, people]) => ({ title, people })) }
    }

    // The roll while an event is on: one tap marks one person, saved at once, so several Scouters can mark together.
    app.get('/api/roll/now', { schema: { response: { 200: RollNow } } }, async (req) => {
      const me = req.me!
      if (!takesRoll(me)) return { events: [] }
      const now = Date.now()
      // From half an hour before it starts until two hours after it ends (an event with no end: four hours after it starts).
      const near = await db.selectFrom('event').select(['id', 'title', 'starts_at', 'ends_at', 'leaders_only', 'adults_only', 'sections'])
        .where('status', '<>', 'cancelled').where('no_attendance', '=', false).where('roll_done_at', 'is', null).where(onCalendars([sectionOf(me)]))
        .where('starts_at', '<', new Date(now + 30 * 60_000)).where('starts_at', '>', new Date(now - 14 * 86400_000)).orderBy('starts_at').execute()
      const on = near.filter((ev) => (ev.ends_at ? ev.ends_at.getTime() + 2 * 3600_000 : ev.starts_at.getTime() + 4 * 3600_000) > now)
      const events = []
      for (const ev of on) events.push(await rollOf(ev, me))
      return { events }
    })

    // The same roll for one event at any time, for the page a Scouter keeps open at the door.
    app.get('/api/events/:id/door', { schema: { params: Id, response: { 200: RollEvent, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!takesRoll(me)) return reply.code(403).send({ error: 'not allowed' })
      const ev = await db.selectFrom('event').select(['id', 'title', 'starts_at', 'ends_at', 'leaders_only', 'adults_only', 'sections', 'no_attendance']).where('id', '=', req.params.id).executeTakeFirst()
      if (!ev || ev.no_attendance) return reply.code(404).send({ error: 'no such event' })
      return rollOf(ev, me)
    })

    app.put('/api/events/:id/attendance/:memberId', { schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }), memberId: Type.Integer({ minimum: 1 }) }), body: HereInput, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!takesRoll(me)) return reply.code(403).send({ error: 'not allowed' })
      const held = await db.selectFrom('event').select(['sections', 'no_attendance']).where('id', '=', req.params.id).executeTakeFirst()
      if (!held || held.no_attendance) return reply.code(404).send({ error: 'no such event' })
      // Someone of a section this Scouter works in or the event is for, or an adult.
      const [memberId] = await membersWithin(db, me, [req.params.memberId], held.sections, true)
      if (!memberId) return reply.code(404).send({ error: 'no such member' })
      // A tap kept on the phone while there was no signal carries its own time: taken when it is from the last two days.
      const said = req.body.at ? new Date(req.body.at) : null
      const when = said && said.getTime() <= Date.now() + 60_000 && said.getTime() > Date.now() - 2 * 86400_000 ? said : new Date()
      await db.transaction().execute(async (tx) => {
        // Marked here: signed in now. Marked gone home: signed out now (and signed in, if they never were); back again clears it.
        if (req.body.here) {
          await tx.insertInto('event_attendance').values({ event_id: req.params.id, member_id: memberId, source: 'tracker', arrived_at: req.body.left ? null : when }).onConflict((oc) => oc.doNothing()).execute()
          if (req.body.left !== undefined) await tx.updateTable('event_attendance').set({ left_at: req.body.left ? when : null }).where('event_id', '=', req.params.id).where('member_id', '=', memberId).execute()
        }
        else await tx.deleteFrom('event_attendance').where('event_id', '=', req.params.id).where('member_id', '=', memberId).execute()
        await syncEventCounts(tx, req.params.id)
      })
      return reply.code(204).send(null)
    })

    /** The roll is finished: the card leaves the home page. Attendance can still be changed on the event's page. */
    app.post('/api/events/:id/roll/done', { schema: { params: Id, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!takesRoll(me)) return reply.code(403).send({ error: 'not allowed' })
      const row = await db.updateTable('event').set({ roll_done_at: new Date() }).where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such event' })
      const { n } = await db.selectFrom('event_attendance').select((eb) => eb.fn.countAll<string>().as('n')).where('event_id', '=', row.id).executeTakeFirstOrThrow()
      await audit(db, me, 'attendance taken', { event: row.id, count: Number(n) })
      return reply.code(204).send(null)
    })

    /** Who to show when taking attendance: active youth and leaders, plus anyone already marked. */
    app.get('/api/events/:id/roll', {
      schema: { params: Id, response: { 200: Type.Array(Type.Object({ memberId: Type.Integer(), firstName: Type.String(), lastName: Type.String(), kind: Type.String(), answer: Type.Union([Type.Null(), Type.String()]), attended: Type.Boolean() })), 403: Problem } },
    }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      const event = await db.selectFrom('event').select(['leaders_only', 'adults_only', 'sections']).where('id', '=', req.params.id).executeTakeFirst()
      const leadersOnly = !!event?.leaders_only || !!event?.adults_only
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
