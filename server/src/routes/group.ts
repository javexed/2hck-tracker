// For the Group Commissioner and the Group Committee: the troop at a glance
// (numbers, screening and training about to lapse, money in totals, who is
// going to what, the forms they decided), and incidents to read and review.
// Totals and Scouters only: no youth's own record is shown here.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { approves, GROUP_SECTION, GroupOverview, IncidentInput, Incidents, IncidentReview, Problem, type Me } from 'shared'
import type { Database } from '../db.js'
import { incidentPdf } from '../incidentpdf.js'
import { audit, seesIncidents, seesRoster, inSection, onCalendars, sectionOf } from '../rules.js'
import { emailOut } from '../sender.js'
import { charges } from './fees.js'

const TZ = 'America/Toronto'
const dayKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ })

/** Each active Scouter's qualifications that have run out, run out within 60 days, or are required and missing. */
/** Scouters whose qualifications lapse soon: a section's, or with the Group in view everyone's. */
export async function lapsing(db: Kysely<Database>, section: number = GROUP_SECTION) {
  const leaders = await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('kind', '=', 'leader').where('status', '=', 'active')
    .$if(section !== GROUP_SECTION, (q) => q.where(inSection(db, section))).orderBy('last_name').orderBy('first_name').execute()
  if (!leaders.length) return []
  const types = await db.selectFrom('qualification').select(['id', 'name', 'short', 'required', 'term_years']).where('retired', '=', false).execute()
  const held = await db.selectFrom('member_qualification').select(['member_id', 'qualification_id', 'expires_on']).where('member_id', 'in', leaders.map((l) => l.id)).execute()
  const today = dayKey(new Date()), soon = dayKey(new Date(Date.now() + 60 * 86400_000))
  const out: { name: string; what: string; expiresOn: string | null; state: 'expired' | 'soon' | 'missing' }[] = []
  for (const l of leaders) {
    const name = `${l.first_name} ${l.last_name}`.trim()
    for (const t of types) {
      const h = held.find((x) => x.member_id === l.id && x.qualification_id === t.id)
      const on = h?.expires_on ? String(h.expires_on).slice(0, 10) : null
      if (!h) { if (t.required) out.push({ name, what: t.short || t.name, expiresOn: null, state: 'missing' }) }
      else if (on && on < today) out.push({ name, what: t.short || t.name, expiresOn: on, state: 'expired' })
      else if (on && on <= soon) out.push({ name, what: t.short || t.name, expiresOn: on, state: 'soon' })
    }
  }
  return out
}

export function groupRoutes(db: Kysely<Database>, mode: 'off' | 'test' = 'off', publicUrl = '', kick: () => void = () => {}): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })

    app.get('/api/group', { schema: { response: { 200: GroupOverview, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!approves(me.role)) return reply.code(403).send(no)
      const now = new Date()
      // One section's numbers, or the whole Group's with the Group in view.
      const section = sectionOf(me), whole = section === GROUP_SECTION
      const count = async (kind: 'youth' | 'leader') => Number((await db.selectFrom('member').select((eb) => eb.fn.countAll<string>().as('n')).where('kind', '=', kind).where('status', '=', 'active')
        .$if(!whole, (q) => q.where(inSection(db, section))).executeTakeFirstOrThrow()).n)
      const patrols = Number((await db.selectFrom('patrol').select((eb) => eb.fn.countAll<string>().as('n')).$if(!whole, (q) => q.where('section_id', '=', section)).executeTakeFirstOrThrow()).n)
      const theirs = whole ? null : new Set((await db.selectFrom('member').select('id').where(inSection(db, section)).execute()).map((m) => m.id))

      // Money: this Scouting year (from September 1), in totals only.
      const year = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1
      const from = new Date(`${year}-09-01T00:00:00-04:00`)
      const season = await db.selectFrom('event').select(['id', 'title', 'starts_at']).where('starts_at', '>=', from).where('status', '<>', 'cancelled').$if(!whole, (q) => q.where(onCalendars([section]))).orderBy('starts_at').execute()
      const seasonIds = season.map((e) => e.id)
      const owed = seasonIds.length ? await charges(db, { eventIds: seasonIds }) : []
      const paidFor = seasonIds.length ? await db.selectFrom('payment').select(['event_id', (eb) => eb.fn.sum<string>('cents').as('cents')]).where('event_id', 'in', seasonIds).groupBy('event_id').execute() : []
      const received = await db.selectFrom('payment').select((eb) => eb.fn.sum<string>('cents').as('cents')).where('on_day', '>=', `${year}-09-01`)
        .$if(!whole, (q) => q.where('member_id', 'in', [...theirs!, 0])).executeTakeFirst()
      // What is owing now is each person's whole balance, as on the Wallets page.
      const all = await charges(db, {})
      const paid = await db.selectFrom('payment').select(['member_id', (eb) => eb.fn.sum<string>('cents').as('cents')]).groupBy('member_id').execute()
      const balance = new Map<number, number>()
      for (const c of all) balance.set(c.memberId, (balance.get(c.memberId) ?? 0) + c.owed)
      for (const p of paid) balance.set(p.member_id, (balance.get(p.member_id) ?? 0) - Number(p.cents))
      // Owing counts current members; those who have left are listed apart on the Wallets page.
      const current = new Set((await db.selectFrom('member').select('id').where('status', '=', 'active').execute()).map((m) => m.id))
      const due = [...balance].filter(([id, n]) => n > 0 && current.has(id) && (!theirs || theirs.has(id))).map(([, n]) => n)
      const moneyEvents = season.map((e) => ({
        eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(),
        chargedCents: owed.filter((c) => c.eventId === e.id).reduce((n, c) => n + c.owed, 0), receivedCents: Number(paidFor.find((p) => p.event_id === e.id)?.cents ?? 0),
      })).filter((e) => e.chargedCents || e.receivedCents)

      // Who is going to what is coming, and who came to what has been.
      const by = (rows: { event_id: number; kind: string }[], id: number, kind: string) => rows.filter((r) => r.event_id === id && r.kind === kind).length
      const ahead = await db.selectFrom('event').leftJoin('activity_form', 'activity_form.event_id', 'event.id').select(['event.id', 'event.title', 'event.starts_at', 'event.ends_at', 'activity_form.status as form'])
        .where('event.starts_at', '>', now).where('event.starts_at', '<', new Date(now.getTime() + 60 * 86400_000)).where('event.status', '<>', 'cancelled').where('event.no_attendance', '=', false).$if(!whole, (q) => q.where(onCalendars([section]))).orderBy('event.starts_at').limit(25).execute()
      const going = ahead.length ? await db.selectFrom('event_signup').innerJoin('member', 'member.id', 'event_signup.member_id').select(['event_signup.event_id', 'member.kind'])
        .where('event_signup.event_id', 'in', ahead.map((e) => e.id)).where('event_signup.answer', '=', 'yes').execute() : []
      const before = await db.selectFrom('event').select(['id', 'title', 'starts_at']).where('starts_at', '<', now).where('starts_at', '>', new Date(now.getTime() - 90 * 86400_000)).where('status', '<>', 'cancelled').$if(!whole, (q) => q.where(onCalendars([section])))
        .where((eb) => eb.exists(eb.selectFrom('event_attendance').select('member_id').whereRef('event_attendance.event_id', '=', 'event.id'))).orderBy('starts_at', 'desc').limit(25).execute()
      const came = before.length ? await db.selectFrom('event_attendance').innerJoin('member', 'member.id', 'event_attendance.member_id').select(['event_attendance.event_id', 'member.kind'])
        .where('event_attendance.event_id', 'in', before.map((e) => e.id)).execute() : []

      const decided = await db.selectFrom('activity_form').innerJoin('event', 'event.id', 'activity_form.event_id')
        .select(['event.id', 'event.title', 'event.starts_at', 'activity_form.status', 'activity_form.decided_at', 'activity_form.decided_by', 'activity_form.decided_by_person', 'activity_form.decision_note'])
        .where('activity_form.decided_at', 'is not', null).$if(!whole, (q) => q.where(onCalendars([section]))).orderBy('activity_form.decided_at', 'desc').limit(40).execute()

      return {
        numbers: { youth: await count('youth'), leaders: await count('leader'), patrols },
        lapsing: await lapsing(db, section),
        money: { since: `${year}-09-01`, chargedCents: owed.reduce((n, c) => n + c.owed, 0), receivedCents: Number(received?.cents ?? 0), owingCents: due.reduce((a, b) => a + b, 0), peopleOwing: due.length, events: moneyEvents },
        coming: ahead.map((e) => ({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(), youth: by(going, e.id, 'youth'), leaders: by(going, e.id, 'leader'), form: e.form ?? null, overnight: !!e.ends_at && e.ends_at.getTime() - e.starts_at.getTime() > 16 * 3600_000 })),
        past: before.map((e) => ({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(), youth: by(came, e.id, 'youth'), leaders: by(came, e.id, 'leader') })),
        decisions: decided.map((d) => ({ eventId: d.id, title: d.title, startsAt: d.starts_at.toISOString(), status: d.status, decidedAt: d.decided_at!.toISOString(), by: d.decided_by, note: d.decision_note, mine: d.decided_by_person === me.id })),
      }
    })

    const incidents = async (me: Me) => {
      const rows = await db.selectFrom('incident').leftJoin('event', 'event.id', 'incident.event_id').selectAll('incident').select('event.title as event_title').orderBy('incident.happened_on', 'desc').orderBy('incident.id', 'desc').limit(200).execute()
      return {
        may: { record: seesRoster(me), review: approves(me.role), report: me.role === 'committee' },
        incidents: rows.map((r) => ({
          id: r.id, happenedOn: String(r.happened_on).slice(0, 10), eventId: r.event_id, eventTitle: r.event_title ?? '', kind: r.kind, title: r.title, what: r.what, action: r.action,
          reportedBy: r.reported_by, createdAt: r.created_at.toISOString(), reviewedAt: r.reviewed_at?.toISOString() ?? null, reviewedBy: r.reviewed_by, reviewNote: r.review_note,
        })),
      }
    }
    app.get('/api/incidents', { schema: { response: { 200: Incidents, 403: Problem } } }, async (req, reply) => (seesIncidents(req.me!) ? incidents(req.me!) : reply.code(403).send(no)))
    app.post('/api/incidents', { schema: { body: IncidentInput, response: { 200: Incidents, 400: Problem, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      const b = req.body
      if (b.eventId && !(await db.selectFrom('event').select('id').where('id', '=', b.eventId).executeTakeFirst())) return reply.code(400).send({ error: 'no such event' })
      const row = await db.insertInto('incident').values({ happened_on: b.happenedOn, event_id: b.eventId ?? null, kind: b.kind, title: b.title.trim(), what: b.what.trim(), action: b.action.trim(), reported_by: me.name, reported_by_person: me.id }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'incident recorded', { incident: row.id, kind: b.kind })
      // The commissioner and the committee are told that there is one to read; what happened stays in the tracker.
      const to = (await db.selectFrom('person').select('email').where('role', 'in', ['commissioner', 'committee']).where('active', '=', true).execute()).map((p) => p.email)
      if (await emailOut(db, mode, to, 'An incident was recorded', `${me.name} recorded an incident on ${b.happenedOn}.\n\nRead it and mark it reviewed: ${publicUrl}/incidents`)) kick()
      return incidents(me)
    })
    // The printable report: for the Group Committee.
    app.get('/api/incidents/:id/report.pdf', { schema: { params: Id } }, async (req, reply) => {
      const me = req.me!
      if (me.role !== 'committee') return reply.code(403).send(no)
      const r = await db.selectFrom('incident').leftJoin('event', 'event.id', 'incident.event_id').selectAll('incident').select('event.title as event_title').where('incident.id', '=', req.params.id).executeTakeFirst()
      if (!r) return reply.code(404).send({ error: 'no such incident' })
      const group = (await db.selectFrom('troop_setting').select('value').where('key', '=', 'doc_name').executeTakeFirst())?.value ?? ''
      const when = (d: Date) => d.toLocaleString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' })
      const KINDS = { injury: 'Injury', illness: 'Illness', near_miss: 'Near miss', behaviour: 'Behaviour', property: 'Property', other: 'Other' }
      const pdf = await incidentPdf({
        group: typeof group === 'string' ? group : '', id: r.id, title: r.title, kind: KINDS[r.kind], happenedOn: String(r.happened_on).slice(0, 10), event: r.event_title ?? '',
        what: r.what, action: r.action, reportedBy: r.reported_by, recordedAt: when(r.created_at),
        reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at ? when(r.reviewed_at) : '', reviewNote: r.review_note, printedBy: me.name, printedAt: when(new Date()),
      })
      await audit(db, me, 'incident report printed', { incident: r.id })
      return reply.type('application/pdf').header('content-disposition', `attachment; filename="incident-report-${r.id}.pdf"`).header('cache-control', 'no-store').send(pdf)
    })
    app.put('/api/incidents/:id/review', { schema: { params: Id, body: IncidentReview, response: { 200: Incidents, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!approves(me.role)) return reply.code(403).send(no)
      const row = await db.updateTable('incident').set({ reviewed_at: new Date(), reviewed_by: me.name, review_note: req.body.note.trim() }).where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such incident' })
      await audit(db, me, 'incident reviewed', { incident: row.id })
      return incidents(me)
    })
  }
}
