// A youth's Scouting record: what they did in a year (a year in review), or everything,
// to print and take along when they move to another group. For whoever may see the member.
import { dayAt, endOfDay } from '../wallclock.js'
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { MemberRecord, Problem } from 'shared'
import type { Database } from '../db.js'
import { loadCatalogue, loadRecords, progressOf } from '../progress.js'
import { COUNTERS, counterTotal, type Counter } from '../counters.js'
import { mayViewMember, serviceHours, TOP_AWARDS } from './progress.js'

const day = (d: unknown) => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10))

export function recordRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    app.get('/api/members/:id/record', {
      schema: {
        params: Type.Object({ id: Type.Integer({ minimum: 1 }) }),
        querystring: Type.Object({ from: Type.Optional(Type.String({ format: 'date' })), to: Type.Optional(Type.String({ format: 'date' })) }),
        response: { 200: MemberRecord, 404: Problem },
      },
    }, async (req, reply) => {
      const id = req.params.id
      if (!(await mayViewMember(db, req.me!, id))) return reply.code(404).send({ error: 'no such member' })
      const m = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'membership_number', 'scouting_since']).where('id', '=', id).executeTakeFirstOrThrow()
      const from = req.query.from ? dayAt(req.query.from) : null
      const to = req.query.to ? endOfDay(req.query.to) : null
      const within = (d: Date) => (!from || d >= from) && (!to || d <= to)

      const [cat, records] = await Promise.all([loadCatalogue(db), loadRecords(db, id)])
      const p = progressOf(cat, records)
      const stays = await db.selectFrom('member_section').innerJoin('section', 'section.id', 'member_section.section_id')
        .select(['section.name', 'member_section.role', 'member_section.status', 'member_section.joined_on', 'member_section.left_on'])
        .where('member_section.member_id', '=', id).orderBy('member_section.joined_on').orderBy('section.position').execute()

      const awarded = records.awards.filter((a) => within(a.at))
      const names = awarded.length ? await db.selectFrom('badge').select(['id', 'name', 'type', (eb) => eb('image', 'is not', null).as('has_image')]).where('id', 'in', awarded.map((a) => a.badge_id)).execute() : []
      const awards = awarded.flatMap((a) => {
        const b = names.find((x) => x.id === a.badge_id)
        return b ? [{ badgeId: b.id, name: b.name, type: b.type, hasImage: !!b.has_image, at: a.at.toISOString() }] : []
      }).sort((a, b) => a.at.localeCompare(b.at))

      const skills = new Map<string, number>()
      for (const b of cat.badges.values()) if (b.oas_skill && b.oas_stage && p.badgeComplete(b.id)) skills.set(b.oas_skill, Math.max(skills.get(b.oas_skill) ?? 0, b.oas_stage))
      const oas = [...skills].sort(([a], [b]) => a.localeCompare(b)).map(([skill, stage]) => ({ skill, stage }))

      // Under way: anything with a requirement signed off that is not complete.
      const signedIn = new Map<string, string[]>()
      for (const k of records.marks) {
        const r = cat.requirements.get(k.requirement_id)
        if (r && k.state === 'done') signedIn.set(r.badge_id, [...(signedIn.get(r.badge_id) ?? []), r.code])
      }
      const underWay = [...signedIn].filter(([badge]) => cat.badges.has(badge) && !p.badgeComplete(badge))
        .map(([badge, signed]) => ({ name: cat.badges.get(badge)!.name, ...p.count(badge), signed: signed.sort() })).sort((a, b) => a.name.localeCompare(b.name))

      // What they came to.
      let q = db.selectFrom('event_attendance').innerJoin('event', 'event.id', 'event_attendance.event_id').selectAll('event')
        .where('event_attendance.member_id', '=', id).where('event.status', '<>', 'cancelled').where('event.leaders_only', '=', false).orderBy('event.starts_at')
      if (from) q = q.where('event.starts_at', '>=', from)
      if (to) q = q.where('event.starts_at', '<=', to)
      const came = await q.execute()
      const said = came.length ? await db.selectFrom('event_review').select(['event_id', 'went_well']).where('member_id', '=', id).where('event_id', 'in', came.map((e) => e.id)).execute() : []
      const badgesAt = (e: { id: number; st_id: string | null }) => [...new Set(records.marks
        .filter((k) => k.state === 'done' && (k.event_id === e.id || (!!e.st_id && k.st_outing_id === e.st_id)))
        .map((k) => cat.badges.get(cat.requirements.get(k.requirement_id)?.badge_id ?? '')?.name).filter((x): x is string => !!x))].sort()
      const events = came.map((e) => ({
        id: e.id, title: e.title, kind: e.kind, startsAt: e.starts_at.toISOString(), endsAt: e.ends_at?.toISOString() ?? null, allDay: e.all_day, location: e.location,
        nights: e.nights, badges: badgesAt(e), said: said.find((x) => x.event_id === e.id)?.went_well ?? '',
      }))

      // In the dates: what was added to each count then, or what the events they came to carried, whichever is more.
      const added = (c: Counter) => Math.max(0, ...COUNTERS[c].map((r) => records.tallies.filter((t) => t.requirement_id === r && t.kind === 'add' && within(t.at)).reduce((n, t) => n + Number(t.amount), 0)))
      const hoursIn = Math.max(0, ...Object.values(TOP_AWARDS).map((b) => records.tallies.filter((t) => t.requirement_id === `${b}.C3` && t.kind === 'add' && within(t.at)).reduce((n, t) => n + Number(t.amount), 0)))
      const totals = { nights: counterTotal(p.tally, 'nights'), hikes: counterTotal(p.tally, 'hikes'), serviceHours: serviceHours(p.tally), stages: p.stagesComplete() }
      const whole = !from && !to
      const counts = {
        nights: whole ? totals.nights : Math.max(added('nights'), came.reduce((n, e) => n + e.nights, 0)),
        hikes: whole ? totals.hikes : Math.max(added('hikes'), came.reduce((n, e) => n + e.hikes, 0)),
        serviceHours: whole ? totals.serviceHours : Math.max(hoursIn, came.reduce((n, e) => n + Number(e.service_hours), 0)),
        events: came.length, signedOff: records.marks.filter((k) => k.state === 'done' && within(k.at)).length,
      }
      const group = (await db.selectFrom('troop_setting').select('value').where('key', '=', 'group').executeTakeFirst())?.value ?? ''
      return {
        member: { id: m.id, name: `${m.first_name} ${m.last_name}`.trim(), membershipNumber: m.membership_number, scoutingSince: day(m.scouting_since) },
        group, from: req.query.from ?? null, to: req.query.to ?? null,
        stays: stays.map((s) => ({ section: s.name, role: s.role, status: s.status, joinedOn: day(s.joined_on), leftOn: day(s.left_on) })),
        awards, oas, underWay, counts, totals, events,
      }
    })
  }
}
