// Lists leaders print or take along: an outing's emergency list, and who came to what.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { AttendanceReport, AwardReport, EmergencyList, MoneyReport, PROGRAM_AREAS, Problem, SeasonReport, ServicePinInput, ServicePins, TallyReport, UNIFORM_SIZES, UniformSizes, WallChart, approves, type PrivateDetail } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit, has, inSection, onCalendars, sectionOf, seesForms, seesRoster } from '../rules.js'
import type { Me } from 'shared'
import { loadCatalogue, loadManyRecords, progressOf } from '../progress.js'
import { plain } from '../ics.js'
import { charges, handlesMoney } from './fees.js'
import { emergencyPdf } from '../emergencypdf.js'
import { planMap } from '../planmap.js'
import { documents, logoForPrint } from './documents.js'

const day = (d: Date, time: boolean) => d.toLocaleString('en-CA', { timeZone: 'America/Toronto', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', ...(time ? { hour: 'numeric', minute: '2-digit' } : {}) })
const sameDay = (a: Date, b: Date) => a.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }) === b.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
const hour = (d: Date) => d.toLocaleTimeString('en-CA', { timeZone: 'America/Toronto', hour: 'numeric', minute: '2-digit' })
const whenText = (from: Date, to: Date | null, allDay: boolean) =>
  !to ? day(from, !allDay) : sameDay(from, to) ? (allDay ? day(from, false) : `${day(from, true)} to ${hour(to)}`) : `${day(from, !allDay)} to ${day(to, !allDay)}`

/**
 * Who of those going holds first aid in date on the day, with what they hold: "Lee L (Standard First Aid); Sam S (Wilderness First Aid)".
 * What the plan prints when a leader has not named the first aiders themself.
 */
export async function firstAidersGoing(db: Kysely<Database>, eventId: number): Promise<string> {
  const e = await db.selectFrom('event').select('starts_at').where('id', '=', eventId).executeTakeFirst()
  if (!e) return ''
  const onDay = e.starts_at.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
  const rows = await db.selectFrom('member_qualification').innerJoin('qualification', 'qualification.id', 'member_qualification.qualification_id').innerJoin('member', 'member.id', 'member_qualification.member_id')
    .select(['member.id', 'member.first_name', 'member.last_name', 'qualification.name', 'qualification.category'])
    .where('qualification.retired', '=', false)
    .where('member.id', 'in', db.selectFrom('event_signup').select('member_id').where('event_id', '=', eventId).where('answer', '=', 'yes'))
    .where((eb) => eb.or([eb('member_qualification.expires_on', 'is', null), eb('member_qualification.expires_on', '>=', onDay)]))
    .orderBy('member.last_name').orderBy('member.first_name').orderBy('qualification.name').execute()
  const held = new Map<number, { name: string; holds: string[] }>()
  for (const r of rows.filter((q) => /first aid/i.test(`${q.category} ${q.name}`))) {
    const one = held.get(r.id) ?? { name: `${r.first_name} ${r.last_name}`.trim(), holds: [] }
    one.holds.push(r.name)
    held.set(r.id, one)
  }
  return [...held.values()].map((h) => `${h.name} (${h.holds.join(', ')})`).join('; ')
}

export function reportRoutes(db: Kysely<Database>, sealer: Sealer, webDir?: string, fetcher: typeof fetch = fetch): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }

    // Everyone going on an outing with how to reach their family and what a first-aider must know.
    // Private details: only for leaders who may see them, and each look is recorded.
    async function emergency(id: number): Promise<EmergencyList | null> {
      const e = await db.selectFrom('event').select(['id', 'title', 'starts_at', 'ends_at', 'all_day', 'location', 'first_aiders', 'hospital', 'meeting_point', 'pin_lat', 'pin_lon']).where('id', '=', id).executeTakeFirst()
      if (!e) return null
      const people = await db.selectFrom('member').leftJoin('patrol', 'patrol.id', 'member.patrol_id')
        .select(['member.id', 'member.first_name', 'member.last_name', 'member.kind', 'member.birthdate', 'member.private_details', 'patrol.name as patrol'])
        .where((eb) => eb.or([
          eb('member.id', 'in', eb.selectFrom('event_signup').select('member_id').where('event_id', '=', e.id).where('answer', '=', 'yes')),
          eb('member.id', 'in', eb.selectFrom('event_attendance').select('member_id').where('event_id', '=', e.id)),
        ])).orderBy('member.kind', 'desc').orderBy('member.last_name').orderBy('member.first_name').execute()
      const ids = people.map((p) => p.id)
      const family = ids.length ? await db.selectFrom('member_viewer').select(['member_id', 'email']).where('member_id', 'in', ids).execute() : []
      const form = await db.selectFrom('activity_form').leftJoin('member', 'member.id', 'activity_form.leader_in_charge')
        .select(['activity_form.emergency_contact', 'member.first_name', 'member.last_name']).where('activity_form.event_id', '=', e.id).executeTakeFirst()
      const of = (details: PrivateDetail[], kind: PrivateDetail['kind']) => details.filter((d) => d.kind === kind).map((d) => (d.label ? `${d.label}: ${d.value}` : d.value))
      return {
        event: { id: e.id, title: e.title, startsAt: e.starts_at.toISOString(), endsAt: e.ends_at?.toISOString() ?? null, allDay: e.all_day, location: e.location, pin: e.pin_lat !== null && e.pin_lon !== null ? { lat: e.pin_lat, lon: e.pin_lon } : null },
        scouterInCharge: form?.first_name ? `${form.first_name} ${form.last_name ?? ''}`.trim() : '',
        emergencyContact: form?.emergency_contact ?? '',
        // Named by a leader, or else whoever of those going holds first aid in date.
        firstAiders: e.first_aiders || (await firstAidersGoing(db, e.id)), hospital: e.hospital, meetingPoint: e.meeting_point,
        people: people.map((p) => {
          const d = p.private_details ? sealer.open<PrivateDetail[]>(p.private_details) : []
          return {
            memberId: p.id, name: `${p.first_name} ${p.last_name}`.trim(), kind: p.kind, patrol: p.patrol ?? '', birthdate: p.birthdate,
            phones: of(d, 'phone'), address: of(d, 'address'), allergies: of(d, 'allergies'), diet: of(d, 'diet'), health: of(d, 'healthnotes'),
            familyEmails: family.filter((f) => f.member_id === p.id).map((f) => f.email).sort(),
          }
        }),
      }
    }
    /** What this outing's plan says for itself, and the Scouters going with what they hold. */
    async function ownPlan(eventId: number, adults: { id: number; name: string }[]) {
      const e = await db.selectFrom('event').select(['starts_at', 'evacuation', 'emergency_driver', 'equipment', 'risks', 'route']).where('id', '=', eventId).executeTakeFirstOrThrow()
      const held = adults.length ? await db.selectFrom('member_qualification').innerJoin('qualification', 'qualification.id', 'member_qualification.qualification_id')
        .select(['member_qualification.member_id', 'member_qualification.expires_on', 'qualification.name', 'qualification.short', 'qualification.category'])
        .where('member_qualification.member_id', 'in', adults.map((a) => a.id)).where('qualification.retired', '=', false).orderBy('qualification.category').orderBy('qualification.name').execute() : []
      const onDay = e.starts_at.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
      const aid = (q: (typeof held)[number]) => /first aid/i.test(`${q.category} ${q.name}`)
      const inCharge = await db.selectFrom('activity_form').innerJoin('member', 'member.id', 'activity_form.leader_in_charge').select('member.private_details').where('activity_form.event_id', '=', eventId).executeTakeFirst()
      const phone = inCharge?.private_details ? sealer.open<PrivateDetail[]>(inCharge.private_details).find((x) => x.kind === 'phone')?.value ?? '' : ''
      return {
        evacuation: e.evacuation, emergencyDriver: e.emergency_driver, equipment: e.equipment, risks: e.risks, inChargePhone: phone, route: e.route,
        scouters: adults.map((a) => {
          const mine = held.filter((q) => q.member_id === a.id), fa = mine.filter(aid)
          return {
            name: a.name, training: mine.filter((q) => !aid(q)).map((q) => q.short || q.name).join(', '),
            firstAid: fa.map((q) => `${q.name}${q.expires_on ? `, ${q.expires_on < onDay ? 'EXPIRED' : 'to'} ${q.expires_on}` : ''}`).join('\n'),
            expired: fa.length > 0 && fa.every((q) => !!q.expires_on && q.expires_on < onDay),
          }
        }),
      }
    }
    const maySee = (me: Me) => seesRoster(me) && has(me, 'private')
    /** A Scouter without the medical tick still gets the list of an event from the day before it starts to the day after it ends: whoever runs the night needs it. */
    async function onTheDay(me: Me, eventId: number) {
      if (me.role !== 'leader') return false
      const e = await db.selectFrom('event').select(['starts_at', 'ends_at']).where('id', '=', eventId).executeTakeFirst()
      if (!e) return false
      const day = 86400000, now = Date.now()
      return now >= e.starts_at.getTime() - day && now <= (e.ends_at ?? e.starts_at).getTime() + day
    }
    app.get('/api/events/:id/emergency-list', { schema: { params: Id, response: { 200: EmergencyList, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!maySee(req.me!) && !(await onTheDay(req.me!, req.params.id))) return reply.code(403).send(no)
      const list = await emergency(req.params.id)
      if (!list) return reply.code(404).send({ error: 'no such event' })
      await audit(db, req.me!, 'emergency list viewed', { event: list.event.id, people: list.people.length })
      return list
    })

    // The same as a PDF to print: the emergency response plan, then everyone going.
    // Without contacts it is the copy for approval: for any leader, the commissioner and the committee.
    app.get('/api/events/:id/emergency-plan.pdf', { schema: { params: Id, querystring: Type.Object({ contacts: Type.Optional(Type.Boolean()), inline: Type.Optional(Type.Boolean()) }) } }, async (req, reply) => {
      const planOnly = req.query.contacts === false
      if (planOnly ? !seesForms(req.me!) : !maySee(req.me!) && !(await onTheDay(req.me!, req.params.id))) return reply.code(403).send(no)
      const full = await emergency(req.params.id)
      if (!full) return reply.code(404).send({ error: 'no such event' })
      const youth = full.people.filter((x) => x.kind === 'youth').length
      const list = planOnly ? { ...full, people: [] } : full
      const d = await documents(db)
      const own = await ownPlan(list.event.id, full.people.filter((x) => x.kind !== 'youth').map((x) => ({ id: x.memberId, name: x.name })))
      const pdf = await emergencyPdf({
        map: list.event.pin ? await planMap(list.event.pin, own.route, fetcher) : null,
        troop: d.name, logo: await logoForPrint(db, webDir), numbers: d.numbers, printedBy: req.me!.name, list,
        when: whenText(new Date(list.event.startsAt), list.event.endsAt ? new Date(list.event.endsAt) : null, list.event.allDay),
        firstAiders: list.firstAiders, hospital: list.hospital, meetingPoint: list.meetingPoint,
        planOnly, going: { youth, adults: full.people.length - youth },
        contacts: d.contacts, procedures: d.procedures, communications: d.communications, kits: d.kits,
        ...own,
      })
      if (!planOnly) await audit(db, req.me!, 'emergency plan printed', { event: list.event.id, people: list.people.length })
      return reply.type('application/pdf').header('content-disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="emergency-response-plan-${list.event.id}${planOnly ? '-for-approval' : '-leaders-copy'}.pdf"`).header('cache-control', 'no-store').send(pdf)
    })

    // Who came to what, over a stretch of time: events where attendance was taken.
    // A season in one page, for leaders, the commissioner and the committee.
    app.get('/api/reports/season', {
      schema: { querystring: Type.Object({ from: Type.String({ format: 'date' }), to: Type.String({ format: 'date' }) }), response: { 200: SeasonReport, 403: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me) && !approves(me.role)) return reply.code(403).send(no)
      const from = new Date(`${req.query.from}T00:00:00-05:00`), to = new Date(`${req.query.to}T23:59:59-05:00`)
      const events = await db.selectFrom('event').selectAll().where('starts_at', '>=', from).where('starts_at', '<=', to).where(onCalendars([sectionOf(me)]))
        .where('status', '<>', 'cancelled').where('no_attendance', '=', false).orderBy('starts_at').execute()
      const ids = events.map((e) => e.id)
      const came = ids.length ? await db.selectFrom('event_attendance').innerJoin('member', 'member.id', 'event_attendance.member_id')
        .select(['event_attendance.event_id', (eb) => eb.fn.countAll<string>().as('n')]).where('event_attendance.event_id', 'in', ids).where('member.kind', '=', 'youth').groupBy('event_attendance.event_id').execute() : []
      const cameTo = new Map(came.map((c) => [c.event_id, Number(c.n)]))
      const reviews = ids.length ? await db.selectFrom('event_review').innerJoin('member', 'member.id', 'event_review.member_id')
        .select(['event_review.event_id', 'event_review.rating', 'event_review.went_well', 'member.first_name']).where('event_review.event_id', 'in', ids).orderBy('event_review.at').execute() : []
      const reqIds = [...new Set(events.flatMap((e) => e.requirement_ids))]
      const badgeOf = new Map((reqIds.length ? await db.selectFrom('requirement').innerJoin('badge', 'badge.id', 'requirement.badge_id').select(['requirement.id', 'badge.name']).where('requirement.id', 'in', reqIds).execute() : []).map((r) => [r.id, r.name]))
      // A camp with no number given counts the nights between its first and last day.
      const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
      const nightsOf = (e: (typeof events)[number]) => e.nights || (e.ends_at && /camp|expedition/i.test(e.kind) ? Math.max(0, Math.round((Date.parse(dayOf(e.ends_at)) - Date.parse(dayOf(e.starts_at))) / 86400000)) : 0)
      const mean = (ns: number[]) => (ns.length ? Math.round((ns.reduce((a, b) => a + b, 0) / ns.length) * 10) / 10 : null)
      const tally = (list: string[]) => [...list.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])
      const held = events.filter((e) => e.starts_at <= new Date())
      const [signed, awards, hours, youth] = await Promise.all([
        db.selectFrom('requirement_mark').select((eb) => eb.fn.countAll<string>().as('n')).where('state', '=', 'done').where('at', '>=', from).where('at', '<=', to).executeTakeFirstOrThrow(),
        db.selectFrom('badge_award').innerJoin('badge', 'badge.id', 'badge_award.badge_id').select(['badge.name', (eb) => eb.fn.countAll<string>().as('n')]).where('badge_award.at', '>=', from).where('badge_award.at', '<=', to).groupBy('badge.name').orderBy('n', 'desc').orderBy('badge.name').execute(),
        db.selectFrom('tally_entry').select((eb) => eb.fn.sum<string>('amount').as('n')).where('requirement_id', '=', 'chiefscoutsawardcp.C3').where('kind', '=', 'add').where('at', '>=', from).where('at', '<=', to).executeTakeFirstOrThrow(),
        db.selectFrom('member').select((eb) => eb.fn.countAll<string>().as('n')).where('kind', '=', 'youth').where('status', '=', 'active').where(inSection(db, sectionOf(me))).executeTakeFirstOrThrow(),
      ])
      const areaCount = (id: string) => events.filter((e) => e.areas.includes(id)).length
      return {
        from: req.query.from, to: req.query.to, events: events.length,
        byKind: tally(events.map((e) => e.kind || 'Other')).map(([kind, n]) => ({ kind, n })),
        byArea: PROGRAM_AREAS.map((a) => ({ area: a.id, n: areaCount(a.id) })),
        untagged: events.filter((e) => !e.areas.length).length,
        led: { youth: events.filter((e) => e.led_by === 'youth').length, shared: events.filter((e) => e.led_by === 'shared').length, scouter: events.filter((e) => e.led_by === 'scouter').length, unknown: events.filter((e) => !e.led_by).length },
        youth: Number(youth.n), attendances: [...cameTo.values()].reduce((a, b) => a + b, 0),
        nights: held.reduce((n, e) => n + nightsOf(e), 0), hikes: held.reduce((n, e) => n + e.hikes, 0), serviceHours: Number(hours.n ?? 0),
        signedOff: Number(signed.n), awards: awards.map((a) => ({ name: a.name, n: Number(a.n) })),
        reviewed: events.filter((e) => e.review || reviews.some((r) => r.event_id === e.id)).length, rating: mean(reviews.map((r) => r.rating)),
        list: events.map((e) => {
          const mine = reviews.filter((r) => r.event_id === e.id)
          return {
            id: e.id, title: e.title, kind: e.kind, startsAt: e.starts_at.toISOString(), endsAt: e.ends_at ? e.ends_at.toISOString() : null, allDay: e.all_day,
            areas: e.areas, ledBy: e.led_by, lead: e.lead, aims: e.aims, badges: [...new Set(e.requirement_ids.map((r) => badgeOf.get(r)).filter((x): x is string => !!x))].sort(),
            came: cameTo.get(e.id) ?? 0, nights: nightsOf(e), review: e.review,
            rating: mean(mine.map((r) => r.rating)), ratings: mine.length,
            quotes: mine.filter((r) => r.went_well).slice(0, 3).map((r) => ({ firstName: r.first_name, text: r.went_well })),
          }
        }),
      }
    })

    app.get('/api/reports/attendance', {
      schema: { querystring: Type.Object({ from: Type.String({ format: 'date' }), to: Type.String({ format: 'date' }) }), response: { 200: AttendanceReport, 403: Problem } },
    }, async (req, reply) => {
      if (!seesRoster(req.me!)) return reply.code(403).send(no)
      const from = new Date(`${req.query.from}T00:00:00-05:00`), to = new Date(`${req.query.to}T23:59:59-05:00`)
      const events = await db.selectFrom('event').select(['id', 'title', 'kind', 'starts_at'])
        .where('starts_at', '>=', from).where('starts_at', '<=', to).where('status', '<>', 'cancelled').where(onCalendars([sectionOf(req.me!)]))
        .where('id', 'in', db.selectFrom('event_attendance').select('event_id')).orderBy('starts_at').execute()
      const eventIds = events.map((e) => e.id)
      const came = eventIds.length ? await db.selectFrom('event_attendance').select(['event_id', 'member_id']).where('event_id', 'in', eventIds).execute() : []
      const members = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind', 'status']).where('kind', 'in', ['youth', 'leader']).where(inSection(db, sectionOf(req.me!)))
        .where((eb) => eb.or([eb('status', '=', 'active'), ...(came.length ? [eb('id', 'in', [...new Set(came.map((c) => c.member_id))])] : [])]))
        .orderBy('kind', 'desc').orderBy('last_name').orderBy('first_name').execute()
      return {
        events: events.map((e) => ({ id: e.id, title: e.title, kind: e.kind, startsAt: e.starts_at.toISOString() })),
        members: members.map((m) => ({ memberId: m.id, name: `${m.first_name} ${m.last_name}`.trim(), kind: m.kind, active: m.status === 'active', came: came.filter((c) => c.member_id === m.id).map((c) => c.event_id) })),
      }
    })

    const Range = Type.Object({ from: Type.String({ format: 'date' }), to: Type.String({ format: 'date' }) })
    const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
    const leader = (me: NonNullable<import('fastify').FastifyRequest['me']>) => seesRoster(me)

    // A counted requirement, entry by entry: volunteer hours by default.
    app.get('/api/reports/tallies', {
      schema: { querystring: Type.Intersect([Range, Type.Object({ requirement: Type.Optional(Type.String({ maxLength: 80 })) })]), response: { 200: TallyReport, 403: Problem } },
    }, async (req, reply) => {
      if (!leader(req.me!)) return reply.code(403).send(no)
      const kinds = await db.selectFrom('requirement').innerJoin('badge', 'badge.id', 'requirement.badge_id')
        .select(['requirement.id', 'requirement.text', 'badge.name']).where('requirement.id', 'in', db.selectFrom('tally_entry').select('requirement_id')).orderBy('badge.name').execute()
      const label = (k: (typeof kinds)[number]) => `${k.name}: ${plain(k.text).replace(/\*\*/g, '').replace(/\s*\(\s*\)\s*/g, ' ').trim()}`.slice(0, 90)
      const hours = kinds.find((k) => /hours/i.test(k.text) && /chief/i.test(k.name)) ?? kinds[0]
      const requirementId = req.query.requirement ?? hours?.id ?? ''
      const rows = requirementId
        ? await db.selectFrom('tally_entry').innerJoin('member', 'member.id', 'tally_entry.member_id').leftJoin('event', 'event.id', 'tally_entry.event_id')
            .select(['tally_entry.member_id', 'tally_entry.kind', 'tally_entry.amount', 'tally_entry.at', 'tally_entry.notes', 'tally_entry.event_id', 'event.title', 'member.first_name', 'member.last_name', 'member.status'])
            .where('tally_entry.requirement_id', '=', requirementId).orderBy('member.last_name').orderBy('member.first_name').orderBy('tally_entry.at').orderBy('tally_entry.id').execute()
        : []
      const members = new Map<number, TallyReport['members'][number]>()
      for (const r of rows) {
        const m = members.get(r.member_id) ?? { memberId: r.member_id, name: `${r.first_name} ${r.last_name}`.trim(), active: r.status === 'active', inRange: 0, total: 0, entries: [] }
        members.set(r.member_id, m)
        const amount = Number(r.amount), day = dayOf(r.at)
        m.total = r.kind === 'set' ? amount : m.total + amount
        if (day < req.query.from || day > req.query.to) continue
        if (r.kind === 'add') m.inRange += amount
        m.entries.push({ day, amount, set: r.kind === 'set', notes: r.notes, eventId: r.event_id, eventTitle: r.title ?? null })
      }
      // Adults keep no badge count, so theirs is worked out from what they came to in the section's events.
      const came = await db.selectFrom('event_attendance').innerJoin('member', 'member.id', 'event_attendance.member_id').innerJoin('event', 'event.id', 'event_attendance.event_id')
        .select(['member.id', 'member.first_name', 'member.last_name', 'event.id as event_id', 'event.service_hours'])
        .where('member.kind', '<>', 'youth').where('event.status', '<>', 'cancelled').where(onCalendars([sectionOf(req.me!)]))
        .where('event.starts_at', '>=', new Date(`${req.query.from}T00:00:00-05:00`)).where('event.starts_at', '<', new Date(new Date(`${req.query.to}T00:00:00-05:00`).getTime() + 86400000))
        .orderBy('member.last_name').orderBy('member.first_name').execute()
      const eventIds = [...new Set(came.map((c) => c.event_id))]
      const shifts = eventIds.length
        ? await db.selectFrom('event_shift_signup').innerJoin('event_shift', 'event_shift.id', 'event_shift_signup.shift_id').select(['event_shift.event_id', 'event_shift_signup.member_id', 'event_shift.starts_at', 'event_shift.ends_at']).where('event_shift.event_id', 'in', eventIds).execute()
        : []
      const adults = new Map<number, { memberId: number; name: string; events: number; hours: number }>()
      for (const c of came) {
        const a = adults.get(c.id) ?? { memberId: c.id, name: `${c.first_name} ${c.last_name}`.trim(), events: 0, hours: 0 }
        adults.set(c.id, a)
        const on = shifts.filter((x) => x.event_id === c.event_id && x.member_id === c.id && x.starts_at && x.ends_at)
        a.events++
        a.hours += on.length ? on.reduce((n, x) => n + (x.ends_at!.getTime() - x.starts_at!.getTime()) / 3600000, 0) : Number(c.service_hours)
      }
      return { kinds: kinds.map((k) => ({ requirementId: k.id, label: label(k) })), requirementId, members: [...members.values()].filter((m) => m.active || m.entries.length), adults: [...adults.values()].filter((a) => a.hours > 0).map((a) => ({ ...a, hours: Math.round(a.hours * 4) / 4 })) }
    })

    // Badges awarded between two dates, badge by badge.
    app.get('/api/reports/awards', { schema: { querystring: Range, response: { 200: AwardReport, 403: Problem } } }, async (req, reply) => {
      if (!leader(req.me!)) return reply.code(403).send(no)
      const rows = await db.selectFrom('badge_award').innerJoin('badge', 'badge.id', 'badge_award.badge_id').innerJoin('member', 'member.id', 'badge_award.member_id')
        .select(['badge_award.badge_id', 'badge.name', 'badge_award.member_id', 'member.first_name', 'member.last_name', 'badge_award.at', 'badge_award.presented_on'])
        .where('badge_award.at', '>=', new Date(`${req.query.from}T00:00:00-05:00`)).where('badge_award.at', '<=', new Date(`${req.query.to}T23:59:59-04:00`))
        .orderBy('badge.name').orderBy('badge_award.at').execute()
      const out: AwardReport = []
      for (const r of rows) {
        let b = out.find((x) => x.badgeId === r.badge_id)
        if (!b) out.push((b = { badgeId: r.badge_id, badgeName: r.name, awards: [] }))
        b.awards.push({ memberId: r.member_id, name: `${r.first_name} ${r.last_name}`.trim(), day: dayOf(r.at), handedOut: !!r.presented_on })
      }
      return out
    })

    // Years-of-service pins: how long each active member has been in Scouting, and the highest pin recorded as given.
    const pins = async (me: Me) => {
      const rows = await db.selectFrom('member').leftJoin('service_pin', 'service_pin.member_id', 'member.id')
        .select(['member.id', 'member.first_name', 'member.last_name', 'member.kind', 'member.scouting_since', 'member.joined_on', 'service_pin.years', 'service_pin.given_on'])
        .where('member.status', '=', 'active').where('member.kind', 'in', ['youth', 'leader']).where(inSection(db, sectionOf(me))).orderBy('member.first_name').orderBy('member.last_name').execute()
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
      const whole = (since: string) => { const n = Number(today.slice(0, 4)) - Number(since.slice(0, 4)) - (today.slice(5) < since.slice(5) ? 1 : 0); return Math.max(0, n) }
      return {
        people: rows.map((m) => {
          const since = m.scouting_since ?? m.joined_on
          return { memberId: m.id, name: `${m.first_name} ${m.last_name}`.trim(), kind: m.kind, since: since ? String(since).slice(0, 10) : null, years: since ? whole(String(since).slice(0, 10)) : 0, given: m.years ?? 0, givenOn: m.given_on ? String(m.given_on).slice(0, 10) : null }
        }),
        may: { give: has(me, 'badges') || has(me, 'administer') },
      }
    }
    app.get('/api/reports/pins', { schema: { response: { 200: ServicePins, 403: Problem } } }, async (req, reply) => (leader(req.me!) ? pins(req.me!) : reply.code(403).send(no)))
    app.post('/api/reports/pins', { schema: { body: ServicePinInput, response: { 200: ServicePins, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!leader(me) || !(has(me, 'badges') || has(me, 'administer'))) return reply.code(403).send(no)
      const { memberId, years } = req.body
      const m = await db.selectFrom('member').select('id').where('id', '=', memberId).where(inSection(db, sectionOf(me))).executeTakeFirst()
      if (!m) return reply.code(404).send({ error: 'no such member' })
      if (years === 0) await db.deleteFrom('service_pin').where('member_id', '=', memberId).execute()
      else {
        const set = { years, given_on: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }), given_by: me.name }
        await db.insertInto('service_pin').values({ member_id: memberId, ...set }).onConflict((oc) => oc.column('member_id').doUpdateSet(set)).execute()
      }
      await audit(db, me, 'service pin recorded', { member: memberId, years })
      return pins(me)
    })

    // Who wears which size of uniform shirt: the active youth and Scouters of the section.
    app.get('/api/reports/uniforms', { schema: { response: { 200: UniformSizes, 403: Problem } } }, async (req, reply) => {
      if (!leader(req.me!)) return reply.code(403).send(no)
      const rows = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind', 'uniform_size']).where('status', '=', 'active').where('kind', 'in', ['youth', 'leader']).where(inSection(db, sectionOf(req.me!))).orderBy('first_name').orderBy('last_name').execute()
      const person = (m: (typeof rows)[number]) => ({ memberId: m.id, name: `${m.first_name} ${m.last_name}`.trim(), kind: m.kind })
      const order = (size: string) => { const i = (UNIFORM_SIZES as readonly string[]).indexOf(size); return i < 0 ? 99 : i }
      const sizes = [...new Set(rows.map((m) => m.uniform_size).filter(Boolean))].sort((a, b) => order(a) - order(b) || a.localeCompare(b))
      return { sizes: sizes.map((size) => ({ size, people: rows.filter((m) => m.uniform_size === size).map(person) })), unknown: rows.filter((m) => !m.uniform_size).map(person) }
    })

    // The wall chart: each active youth of the section, with the stage reached in each Outdoor Adventure Skill.
    app.get('/api/reports/wallchart', { schema: { response: { 200: WallChart, 403: Problem } } }, async (req, reply) => {
      if (!leader(req.me!)) return reply.code(403).send(no)
      const section = sectionOf(req.me!)
      const youth = await db.selectFrom('member').leftJoin('patrol', 'patrol.id', 'member.patrol_id').select(['member.id', 'member.first_name', 'member.last_name', 'patrol.name as patrol'])
        .where('member.section_id', '=', section).where('member.kind', '=', 'youth').where('member.status', '=', 'active').orderBy('patrol.name').orderBy('member.first_name').orderBy('member.last_name').execute()
      const cat = await loadCatalogue(db)
      const records = await loadManyRecords(db, youth.map((y) => y.id))
      const staged = [...cat.badges.values()].filter((b) => b.oas_skill && b.oas_stage)
      const skills = [...new Set(staged.map((b) => b.oas_skill!))].sort()
      return {
        skills,
        youth: youth.map((y) => {
          const p = progressOf(cat, records.get(y.id)!)
          return {
            memberId: y.id, name: `${y.first_name} ${y.last_name}`.trim(), group: y.patrol ?? '',
            stages: skills.map((skill) => Math.max(0, ...staged.filter((b) => b.oas_skill === skill && p.badgeComplete(b.id)).map((b) => b.oas_stage!))),
            others: [...p.awards.keys()].filter((id) => !cat.badges.get(id)?.oas_skill).length,
          }
        }),
      }
    })

    // Money over a stretch of dates, member by member. For leaders who handle money.
    app.get('/api/reports/money', { schema: { querystring: Range, response: { 200: MoneyReport, 403: Problem } } }, async (req, reply) => {
      if (!handlesMoney(req.me!)) return reply.code(403).send(no)
      const events = await db.selectFrom('event').select('id').where(onCalendars([sectionOf(req.me!)])).where('starts_at', '>=', new Date(`${req.query.from}T00:00:00-05:00`)).where('starts_at', '<=', new Date(`${req.query.to}T23:59:59-04:00`)).execute()
      const owed = await charges(db, { eventIds: events.map((e) => e.id) })
      // Payments for this section's events, and those for no event from its members.
      const section = sectionOf(req.me!)
      const paid = await db.selectFrom('payment').select(['member_id', 'cents']).where('on_day', '>=', req.query.from).where('on_day', '<=', req.query.to)
        .where((eb) => eb.or([
          eb('event_id', 'in', eb.selectFrom('event').select('event.id').where(onCalendars([section]))),
          eb.and([eb('event_id', 'is', null), eb('member_id', 'in', eb.selectFrom('member').select('member.id').where(inSection(db, section)))]),
        ])).execute()
      const ids = [...new Set([...owed.map((c) => c.memberId), ...paid.map((p) => p.member_id)])]
      if (!ids.length) return []
      const members = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind']).where('id', 'in', ids).orderBy('kind', 'desc').orderBy('last_name').orderBy('first_name').execute()
      return members.map((m) => ({
        memberId: m.id, name: `${m.first_name} ${m.last_name}`.trim(), kind: m.kind,
        chargedCents: owed.filter((c) => c.memberId === m.id).reduce((n, c) => n + c.owed, 0), paidCents: paid.filter((p) => p.member_id === m.id).reduce((n, p) => n + p.cents, 0),
      }))
    })
  }
}
