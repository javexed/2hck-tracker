// Activity application forms: a leader with "schedule" fills one in for an
// event and submits it; the Group Commissioner approves it or sends it back.
// Changing a submitted or approved form takes it back to a draft, so what was
// approved is always what is on file.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely, Selectable } from 'kysely'
import { SCOUTS_SECTION, ACTIVITY_CHECKLIST, CHECKLIST_BY_TRACKER, CHECKLIST_MAY_NOT_APPLY, ActivityFormInput, ActivityFormView, DecisionInput, FormSummary, Problem, TroopDetails, type Me } from 'shared'
import type { ActivityFormTable, Database, FormSnapshot } from '../db.js'
import { emailOut } from '../sender.js'
import { audit, decidesForms, editsRoster, onCalendars, schedules, sectionOf, seesForms } from '../rules.js'

const KEYS = new Set<string>(ACTIVITY_CHECKLIST.map(([k]) => k))
const MAY_NOT_APPLY = new Set<string>(CHECKLIST_MAY_NOT_APPLY)
const BY_TRACKER = new Set<string>(CHECKLIST_BY_TRACKER)

export function formRoutes(db: Kysely<Database>, mode: 'off' | 'test' = 'off', publicUrl = '', kick: () => void = () => {}): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const formOf = (eventId: number) => db.selectFrom('activity_form').selectAll().where('event_id', '=', eventId).executeTakeFirst()

    async function shown(f: Selectable<ActivityFormTable>) {
      const lic = f.leader_in_charge ? await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('id', '=', f.leader_in_charge).executeTakeFirst() : undefined
      return {
        status: f.status, checklist: f.checklist.filter((k) => KEYS.has(k)), notApplicable: f.not_applicable.filter((k) => MAY_NOT_APPLY.has(k) && !f.checklist.includes(k)), risk: f.risk, program: f.program, transportation: f.transportation,
        leaderInCharge: lic ? { id: lic.id, name: `${lic.first_name} ${lic.last_name}` } : null,
        needsConsent: f.needs_consent,
        emergencyContact: f.emergency_contact, international: f.international, tripSummary: f.trip_summary, tourPermit: f.tour_permit, twoScouter: f.two_scouter,
        submitted: f.submitted_at ? { at: f.submitted_at.toISOString(), by: f.submitted_by } : null,
        decided: f.decided_at ? { at: f.decided_at.toISOString(), by: f.decided_by, note: f.decision_note } : null,
      }
    }
    const missing = (f: Selectable<ActivityFormTable>) => {
      const m: string[] = []
      // Every item is answered: ticked, or marked as not applying where that is allowed. The tracker answers its own.
      const open = ACTIVITY_CHECKLIST.filter(([k]) => !BY_TRACKER.has(k) && !f.checklist.includes(k) && !(MAY_NOT_APPLY.has(k) && f.not_applicable.includes(k))).length
      if (open) m.push(open === 1 ? 'one checklist item' : `${open} checklist items`)
      if (!f.risk) m.push('the risk level')
      if (!f.program.trim()) m.push('the program')
      if (!f.leader_in_charge) m.push('the leader in charge')
      if (!f.emergency_contact.trim()) m.push('an emergency contact')
      if (!f.two_scouter) m.push('the two-Scouter confirmation')
      if (f.international && !f.trip_summary.trim()) m.push('the trip summary')
      return m
    }

    const KEYS4 = ['council', 'area', 'group', 'section'] as const
    // Council, area and group are the same for all; each section has its own name on the form ("section" is the Scouts').
    const sectionKey = (section: number) => (section === SCOUTS_SECTION ? 'section' : `section.${section}`)
    async function heading(section: number): Promise<TroopDetails> {
      const rows = await db.selectFrom('troop_setting').selectAll().where('key', 'in', ['council', 'area', 'group', sectionKey(section)]).execute()
      const of = (k: string) => rows.find((r) => r.key === k)?.value ?? ''
      return { council: of('council'), area: of('area'), group: of('group'), section: of(sectionKey(section)) }
    }
    /** The section whose form an event's is: its own, or for a Group event the one in view. */
    const formSection = async (eventId: number, me: Me) =>
      (await db.selectFrom('event').select('section_id').where('id', '=', eventId).executeTakeFirst())?.section_id ?? sectionOf(me)
    const eventOf = (id: number) => db.selectFrom('event').select(['id', 'title', 'starts_at', 'ends_at', 'all_day', 'location', 'description', 'hospital', 'risks', 'first_aiders', 'leaders_only']).where('id', '=', id).executeTakeFirst()
    type Ev = NonNullable<Awaited<ReturnType<typeof eventOf>>>
    const eventFacts = (e: Ev) => ({ title: e.title, startsAt: e.starts_at.toISOString(), endsAt: e.ends_at?.toISOString() ?? null, allDay: e.all_day, location: e.location })
    /** Who is going: said yes, or was there. */
    async function going(eventId: number) {
      const rows = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind'])
        .where((eb) => eb.or([
          eb('id', 'in', eb.selectFrom('event_signup').select('member_id').where('event_id', '=', eventId).where('answer', '=', 'yes')),
          eb('id', 'in', eb.selectFrom('event_attendance').select('member_id').where('event_id', '=', eventId)),
        ])).orderBy('kind').orderBy('last_name').orderBy('first_name').execute()
      return rows.map((m) => ({ memberId: m.id, name: `${m.first_name} ${m.last_name}`.trim(), kind: m.kind as string }))
    }
    // Nights by the troop's own clock: an evening that ends at 10 p.m. is not an overnight, though the day has turned in UTC.
    const dayOf = (d: Date) => Date.parse(d.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }))
    const nightsOf = (e: Ev) => (e.ends_at ? Math.max(0, Math.round((dayOf(e.ends_at) - dayOf(e.starts_at)) / 86400000)) : 0)

    /** The whole page: the form, and around it what the tracker knows. */
    async function page(me: Me, e: Ev, may: { edit: boolean; decide: boolean }) {
      const f = await formOf(e.id)
      const frozen = f && (f.status === 'submitted' || f.status === 'approved') ? f.snapshot : null
      const now = eventFacts(e)
      const people = frozen?.attendees ?? (await going(e.id))
      const signed = f?.needs_consent ? new Set((await db.selectFrom('consent_form').select('member_id').where('event_id', '=', e.id).execute()).map((c) => c.member_id)) : null
      // Membership numbers as they are now: the official form lists them beside each name.
      const numbers = new Map(people.length ? (await db.selectFrom('member').select(['id', 'membership_number']).where('id', 'in', people.map((p) => p.memberId)).execute()).map((m) => [m.id, m.membership_number ?? '']) : [])
      let suggested = null
      if (may.edit) {
        const nights = nightsOf(e)
        const last = await db.selectFrom('activity_form').innerJoin('event', 'event.id', 'activity_form.event_id').select(['activity_form.emergency_contact', 'activity_form.transportation'])
          .where('activity_form.event_id', '!=', e.id).where('activity_form.emergency_contact', '!=', '').orderBy('event.starts_at', 'desc').limit(1).executeTakeFirst()
        const self = await db.selectFrom('person').select('member_id').where('id', '=', me.id).executeTakeFirst()
        const leadersGoing = people.filter((p) => p.kind === 'leader')
        suggested = {
          program: e.description, nights,
          // Scouts Canada: three nights or more is Category 3; any overnight is at least Category 2.
          risk: nights >= 3 ? ('high' as const) : nights >= 1 ? ('medium' as const) : null,
          leaderInCharge: leadersGoing.find((p) => p.memberId === self?.member_id)?.memberId ?? (leadersGoing.length === 1 ? leadersGoing[0]!.memberId : null),
          emergencyContact: last?.emergency_contact ?? '', transportation: '', known: [] as { key: string; why: string; notApplicable: boolean }[],
        }
      }
      // First aid the leaders going hold, in date on the day it starts.
      const onDay = new Date(now.startsAt).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
      const firstAid = new Map<number, string>()
      if (people.length)
        for (const q of await db.selectFrom('member_qualification').innerJoin('qualification', 'qualification.id', 'member_qualification.qualification_id')
          .select(['member_qualification.member_id', 'qualification.name']).where('qualification.category', 'ilike', 'first aid')
          .where('member_qualification.member_id', 'in', people.map((p) => p.memberId))
          .where((eb) => eb.or([eb('member_qualification.expires_on', 'is', null), eb('member_qualification.expires_on', '>=', onDay)])).orderBy('qualification.name').execute())
          firstAid.set(q.member_id, [firstAid.get(q.member_id), q.name].filter(Boolean).join(', '))
      // What the tracker can show is done, so the leader need not tick it by hand: from the emergency plan and who is going.
      if (suggested) {
        const done = (key: string, why: string) => suggested.known.push({ key, why, notApplicable: false })
        if (e.hospital.trim()) done('hospitallocated', 'The emergency response plan names the hospital and how to get there.')
        if (e.risks.length) {
          const n = `${e.risks.length} ${e.risks.length === 1 ? 'risk is' : 'risks are'} listed in the emergency response plan`
          done('hazardsidentified', `${n}.`)
          if (e.hospital.trim()) done('riskassessed', `${n}, with the hospital.`)
        }
        const aiders = people.filter((p) => firstAid.has(p.memberId)).map((p) => p.name)
        if (aiders.length) done('firstaidavailable', `${aiders.join(', ')} ${aiders.length === 1 ? 'holds' : 'hold'} first aid in date on the day.`)
        if (people.some((p) => p.kind === 'youth')) done('emergencycollated', 'The contact list and health details of everyone going are in the tracker, to print with the emergency response plan.')
        // An event for leaders only has no youth and no parents in it.
        if (e.leaders_only) for (const key of ['parentsbriefed', 'parentforms', 'ageappropriate', 'youthprepared']) suggested.known.push({ key, why: 'The event is for leaders only.', notApplicable: true })
        else if (people.length && !people.some((p) => p.kind !== 'youth' && p.kind !== 'leader')) suggested.known.push({ key: 'parentforms', why: 'No parent helpers have said yes.', notApplicable: true })
      }
      return {
        form: f ? await shown(f) : null,
        may: { ...may, troop: editsRoster(me) },
        event: frozen?.event ?? now,
        eventChanged: !!frozen && (frozen.event.startsAt !== now.startsAt || frozen.event.endsAt !== now.endsAt || frozen.event.location !== now.location),
        missing: f && may.edit && (f.status === 'draft' || f.status === 'returned') ? missing(f) : [],
        heading: frozen?.heading ?? (await heading(await formSection(e.id, me))),
        attendees: people.map((p) => ({ ...p, membershipNumber: numbers.get(p.memberId) ?? '', firstAid: firstAid.get(p.memberId) ?? '', consent: signed && p.kind === 'youth' ? (signed.has(p.memberId) ? ('signed' as const) : ('missing' as const)) : null })),
        suggested,
      }
    }

    app.get('/api/troop', { schema: { response: { 200: TroopDetails } } }, async (req) => heading(sectionOf(req.me!)))
    app.put('/api/troop', { schema: { body: TroopDetails, response: { 200: TroopDetails, 403: Problem } } }, async (req, reply) => {
      if (!editsRoster(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      for (const key of KEYS4) {
        const value = req.body[key].trim()
        const as = key === 'section' ? sectionKey(sectionOf(req.me!)) : key
        await db.insertInto('troop_setting').values({ key: as, value }).onConflict((oc) => oc.column('key').doUpdateSet({ value })).execute()
      }
      await audit(db, req.me!, 'troop details changed', {})
      return heading(sectionOf(req.me!))
    })

    app.get('/api/events/:id/form', { schema: { params: Id, response: { 200: ActivityFormView, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesForms(me)) return reply.code(403).send({ error: 'not allowed' })
      const e = await eventOf(req.params.id)
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const f = await formOf(req.params.id)
      return page(me, e, { edit: schedules(me), decide: decidesForms(me) && f?.status === 'submitted' })
    })

    app.put('/api/events/:id/form', { schema: { params: Id, body: ActivityFormInput, response: { 200: ActivityFormView, 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send({ error: 'not allowed' })
      const id = req.params.id
      const e = await eventOf(id)
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const b = req.body
      if (b.leaderInCharge && !(await db.selectFrom('member').select('id').where('id', '=', b.leaderInCharge).executeTakeFirst())) return reply.code(400).send({ error: 'no such leader' })
      const before = await formOf(id)
      const values = {
        checklist: ACTIVITY_CHECKLIST.map(([k]) => k as string).filter((k) => !BY_TRACKER.has(k) && b.checklist.includes(k)),
        not_applicable: CHECKLIST_MAY_NOT_APPLY.filter((k) => b.notApplicable?.includes(k) && !b.checklist.includes(k)), risk: b.risk, program: b.program.trim(),
        transportation: b.transportation.trim(), leader_in_charge: b.leaderInCharge, needs_consent: b.needsConsent, updated_at: new Date(), source: 'tracker' as const,
        emergency_contact: b.emergencyContact.trim(), international: b.international, trip_summary: b.international ? b.tripSummary.trim() : '', tour_permit: b.international && b.tourPermit, two_scouter: b.twoScouter, snapshot: null,
        // Any change makes it a draft again: what was approved stays what is on file.
        status: 'draft' as const, submitted_at: null, submitted_by: '', submitted_by_person: null, decided_at: null, decided_by: '', decided_by_person: null, decision_note: before?.status === 'returned' ? before.decision_note : '',
      }
      await db.insertInto('activity_form').values({ event_id: id, ...values }).onConflict((oc) => oc.column('event_id').doUpdateSet(values)).execute()
      await audit(db, me, 'activity form changed', { event: id, was: before?.status ?? null })
      return page(me, e, { edit: true, decide: false })
    })

    app.post('/api/events/:id/form/submit', { schema: { params: Id, response: { 200: ActivityFormView, 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send({ error: 'not allowed' })
      const f = await formOf(req.params.id)
      if (!f) return reply.code(404).send({ error: 'no form yet' })
      if (f.status === 'submitted' || f.status === 'approved') return reply.code(409).send({ error: 'already submitted' })
      const m = missing(f)
      if (m.length) return reply.code(400).send({ error: `Still needed: ${m.join(', ')}.` })
      const e = (await eventOf(req.params.id))!
      const snapshot: FormSnapshot = { event: eventFacts(e), heading: await heading(await formSection(e.id, me)), attendees: await going(e.id) }
      await db.updateTable('activity_form').set({ status: 'submitted', submitted_at: new Date(), submitted_by: me.name, submitted_by_person: me.id, updated_at: new Date(), source: 'tracker', snapshot: JSON.stringify(snapshot) }).where('id', '=', f.id).execute()
      await audit(db, me, 'activity form submitted', { event: req.params.id })
      // Whoever approves is told it is waiting.
      const approvers = (await db.selectFrom('person').select('email').where('role', 'in', ['commissioner', 'committee']).where('active', '=', true).execute()).map((p) => p.email)
      const on = e.starts_at.toLocaleDateString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'long' })
      if (await emailOut(db, mode, approvers, `Activity form to approve: ${e.title}`, `${me.name} has signed and submitted the Adventure Application Form for ${e.title}, ${on}.\n\nThe Group Commissioner approves it or sends it back; the Group Committee may do so when the Commissioner is away.\n\n${publicUrl}/events/${e.id}/form`)) kick()
      return page(me, e, { edit: true, decide: decidesForms(me) })
    })

    app.post('/api/events/:id/form/decision', { schema: { params: Id, body: DecisionInput, response: { 200: ActivityFormView, 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!decidesForms(me)) return reply.code(403).send({ error: 'not allowed' })
      const f = await formOf(req.params.id)
      if (!f) return reply.code(404).send({ error: 'no form yet' })
      if (f.status !== 'submitted') return reply.code(409).send({ error: 'not waiting for approval' })
      if (!req.body.approve && !req.body.note.trim()) return reply.code(400).send({ error: 'Say what needs changing.' })
      // The Group Commissioner approves; the committee signs in their place when they are away, and the form says so.
      const standIn = me.role === 'committee'
      const signer = standIn ? `${me.name} (Group Committee, for the Group Commissioner)` : me.name
      await db.updateTable('activity_form').set({
        status: req.body.approve ? 'approved' : 'returned', decided_at: new Date(), decided_by: signer, decided_by_person: me.id, decision_note: req.body.note.trim(), updated_at: new Date(), source: 'tracker',
      }).where('id', '=', f.id).execute()
      await audit(db, me, req.body.approve ? 'activity form approved' : 'activity form sent back', { event: req.params.id })
      // The leader who submitted it is told what was decided.
      const by = f.submitted_by_person ? await db.selectFrom('person').select('email').where('id', '=', f.submitted_by_person).where('active', '=', true).executeTakeFirst() : undefined
      const ev = (await eventOf(req.params.id))!
      const note = req.body.note.trim()
      if (by && await emailOut(db, mode, [by.email], `Activity form ${req.body.approve ? 'approved' : 'sent back'}: ${ev.title}`,
        `${me.name} has ${req.body.approve ? 'approved' : 'sent back'} the Adventure Application Form for ${ev.title}.${note ? `\n\n${req.body.approve ? 'Note' : 'What needs changing'}: ${note}` : ''}\n\n${publicUrl}/events/${ev.id}/form`)) kick()
      if (standIn) {
        const commissioners = (await db.selectFrom('person').select('email').where('role', '=', 'commissioner').where('active', '=', true).execute()).map((p) => p.email)
        if (await emailOut(db, mode, commissioners, `Activity form ${req.body.approve ? 'approved' : 'sent back'} in your place: ${ev.title}`,
          `${me.name}, of the Group Committee, has ${req.body.approve ? 'approved' : 'sent back'} the Adventure Application Form for ${ev.title} in your place.${note ? `\n\nNote: ${note}` : ''}\n\n${publicUrl}/events/${ev.id}/form`)) kick()
      }
      return page(me, (await eventOf(req.params.id))!, { edit: schedules(me), decide: false })
    })

    // Forms by status, for the commissioner's list and the leaders'.
    app.get('/api/forms', {
      schema: { querystring: Type.Object({ status: Type.Optional(Type.String({ pattern: '^(draft|submitted|approved|returned)$' })) }), response: { 200: Type.Array(FormSummary), 403: Problem } },
    }, async (req, reply) => {
      if (!seesForms(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      let q = db.selectFrom('activity_form').innerJoin('event', 'event.id', 'activity_form.event_id')
        .select(['event.id', 'event.title', 'event.starts_at', 'activity_form.status', 'activity_form.risk', 'activity_form.source']).orderBy('event.starts_at')
      if (req.query.status) q = q.where('activity_form.status', '=', req.query.status as 'draft')
      q = q.where(onCalendars([sectionOf(req.me!)]))
      return (await q.execute()).map((r) => ({ eventId: r.id, title: r.title, startsAt: r.starts_at.toISOString(), status: r.status, risk: r.risk, imported: r.source === 'scoutstracker' }))
    })
  }
}
