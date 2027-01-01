// The home page: what the signed-in person should look at now. Families: events
// to answer, consent forms to sign, a scout's work to confirm, money owing,
// answers from the team. Leaders: work to review, events needing something,
// the team's inbox, money owing. The commissioner: forms to approve.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { Kysely } from 'kysely'
import { Home, type Me } from 'shared'
import type { Database } from '../db.js'
import { decidesForms, eventSections, inSection, onCalendars, ownMemberIds, rosterSections, schedules, sectionOf, seesLeaderEvents, seesRoster, answersFamilies, signsOff } from '../rules.js'
import { charges, handlesMoney } from './fees.js'
import { threadsFor } from './inbox.js'
import { lapsing } from './group.js'
import { proposalsFor } from './proposals.js'


export function homeRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const iso = (d: Date | null) => d?.toISOString() ?? null
    const facts = (e: { id: number; title: string; starts_at: Date; ends_at: Date | null; all_day: boolean; location: string }) =>
      ({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(), endsAt: iso(e.ends_at), allDay: e.all_day, location: e.location })

    async function family(me: Me) {
      const own = [...(await ownMemberIds(db, me))]
      const youth = own.length ? await db.selectFrom('member').select(['id', 'first_name', 'section_id']).where('id', 'in', own).where('kind', '=', 'youth').where('status', '=', 'active').orderBy('first_name').execute() : []
      const ids = youth.map((y) => y.id)
      const nameOf = new Map(youth.map((y) => [y.id, y.first_name]))
      const now = new Date()
      const soon = await db.selectFrom('event').selectAll().where((eb) => eb.or([eb('ends_at', '>', now), eb.and([eb('ends_at', 'is', null), eb('starts_at', '>', now)])]))
        .where('status', '<>', 'cancelled').where('leaders_only', '=', false).where('adults_only', '=', false).where(onCalendars([...new Set([...eventSections(me), ...youth.map((y) => y.section_id)])])).orderBy('starts_at').limit(40).execute()
      const eventIds = soon.map((e) => e.id)
      const signups = ids.length && eventIds.length ? await db.selectFrom('event_signup').select(['event_id', 'member_id', 'answer']).where('event_id', 'in', eventIds).where('member_id', 'in', ids).execute() : []
      const answer = (e: number, m: number) => signups.find((s) => s.event_id === e && s.member_id === m)?.answer ?? null

      // A date to remember is not a thing to come to.
      const asked = soon.filter((e) => e.signups_open && !e.no_attendance).map((e) => ({ e, youth: youth.filter((y) => e.sections.includes(y.section_id) && answer(e.id, y.id) === null) })).filter((x) => x.youth.length).slice(0, 8)
      // The badge work each of those counts toward, and how much of it each youth still needs.
      const reqIds = [...new Set(asked.flatMap((x) => x.e.requirement_ids))]
      const reqs = reqIds.length ? await db.selectFrom('requirement').innerJoin('badge', 'badge.id', 'requirement.badge_id').select(['requirement.id', 'badge.name'])
        .where('requirement.id', 'in', reqIds).where('requirement.counts', '=', true).execute() : []
      const badgeOf = new Map(reqs.map((r) => [r.id, r.name]))
      const have = reqs.length && ids.length ? new Set((await db.selectFrom('requirement_mark').select(['member_id', 'requirement_id']).where('state', '=', 'done')
        .where('member_id', 'in', ids).where('requirement_id', 'in', reqs.map((r) => r.id)).execute()).map((m) => `${m.member_id} ${m.requirement_id}`)) : new Set<string>()
      // A section that pays differently for a shared event: each youth is shown their own section's cost.
      const otherCost = new Map((asked.length ? await db.selectFrom('event_section_cost').selectAll().where('event_id', 'in', asked.map((x) => x.e.id)).execute() : []).map((c) => [`${c.event_id} ${c.section_id}`, c.youth_cents]))
      const answers = asked.map(({ e, youth: waiting }) => {
        const work = e.requirement_ids.filter((r) => badgeOf.has(r))
        return {
          ...facts(e), costCents: e.cost_youth_cents, guestsAllowed: e.guests_allowed, costGuestCents: e.cost_guest_cents, badges: [...new Set(work.map((r) => badgeOf.get(r)!))].sort(),
          youth: waiting.map((y) => ({ memberId: y.id, firstName: y.first_name, costCents: otherCost.get(`${e.id} ${y.section_id}`) ?? e.cost_youth_cents, need: work.filter((r) => !have.has(`${y.id} ${r}`)).length })),
        }
      })

      // Consent forms: asked for by the event's form, the youth is going, a parent has not signed.
      let consents: Home['consents'] = []
      if (me.role !== 'youth' && ids.length && eventIds.length) {
        const asking = await db.selectFrom('activity_form').select('event_id').where('event_id', 'in', eventIds).where('needs_consent', '=', true).execute()
        const signed = asking.length ? await db.selectFrom('consent_form').select(['event_id', 'member_id']).where('event_id', 'in', asking.map((a) => a.event_id)).where('member_id', 'in', ids).execute() : []
        consents = asking.flatMap((a) => {
          const e = soon.find((x) => x.id === a.event_id)!
          return youth.filter((y) => answer(e.id, y.id) === 'yes' && !signed.some((s) => s.event_id === e.id && s.member_id === y.id))
            .map((y) => ({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(), memberId: y.id, firstName: y.first_name }))
        })
      }

      // What a scout says is done, for a parent to confirm.
      const confirm = me.role !== 'youth' && ids.length
        ? (await db.selectFrom('requirement_mark').innerJoin('requirement', 'requirement.id', 'requirement_mark.requirement_id').innerJoin('badge', 'badge.id', 'requirement.badge_id')
            .select(['requirement_mark.member_id', 'requirement_mark.notes', 'requirement.id', 'requirement.code', 'requirement.text', 'badge.id as badge_id', 'badge.name'])
            .where('requirement_mark.state', '=', 'claimed').where('requirement_mark.member_id', 'in', ids).orderBy('requirement_mark.at').limit(30).execute())
            .map((r) => ({ memberId: r.member_id, firstName: nameOf.get(r.member_id) ?? '', badgeId: r.badge_id, badgeName: r.name, requirementId: r.id, code: r.code, text: r.text.slice(0, 200), notes: r.notes }))
        : []

      // Money owing, per youth.
      const owed = await charges(db, { memberIds: ids })
      const paid = ids.length ? await db.selectFrom('payment').select(['member_id', (eb) => eb.fn.sum<string>('cents').as('cents')]).where('member_id', 'in', ids).groupBy('member_id').execute() : []
      // Money is the parents' to see to, not the scout's.
      const owing = me.role === 'youth' ? [] : youth.map((y) => ({ memberId: y.id, firstName: y.first_name, cents: owed.filter((c) => c.memberId === y.id).reduce((n, c) => n + c.owed, 0) - Number(paid.find((p) => p.member_id === y.id)?.cents ?? 0) })).filter((o) => o.cents > 0)

      // Only the very next thing on the calendar: the rest is the calendar's to show.
      const upcoming = soon.slice(0, 1).map((e) => ({ ...facts(e), status: e.status, going: youth.filter((y) => answer(e.id, y.id) === 'yes').map((y) => y.first_name) }))
      // Review: what a youth came to in the last three weeks and has not said anything about.
      const reviews = ids.length
        ? (await db.selectFrom('event_attendance').innerJoin('event', 'event.id', 'event_attendance.event_id')
            .select(['event.id', 'event.title', 'event.starts_at', 'event_attendance.member_id'])
            .where('event_attendance.member_id', 'in', ids).where('event.status', '<>', 'cancelled').where('event.leaders_only', '=', false)
            .where('event.starts_at', '<', now).where('event.starts_at', '>', new Date(now.getTime() - 21 * 86400000))
            .where((eb) => eb.not(eb.exists(eb.selectFrom('event_review').select('member_id').whereRef('event_review.event_id', '=', 'event.id').whereRef('event_review.member_id', '=', 'event_attendance.member_id'))))
            .orderBy('event.starts_at', 'desc').limit(6).execute())
            .filter((r) => nameOf.has(r.member_id)).map((r) => ({ eventId: r.id, title: r.title, startsAt: r.starts_at.toISOString(), memberId: r.member_id, firstName: nameOf.get(r.member_id)! }))
        : []
      // A parent's own youth, to show how each is getting on. A youth sees their own on the same page already.
      const sections = me.role !== 'youth' && youth.length ? await db.selectFrom('section').select(['id', 'key', 'name']).execute() : []
      const children = me.role === 'youth' ? [] : youth.map((y) => {
        const s = sections.find((x) => x.id === y.section_id)
        return { memberId: y.id, firstName: y.first_name, section: s?.name ?? '', sectionKey: s?.key ?? '' }
      })
      return { answers, consents, confirm, owing, upcoming, reviews, children }
    }

    /** Who owes what, over everyone: worked out once for a page, however many sections ask. */
    const balances = () => {
      let totals: Promise<Map<number, number>> | null = null
      return () => (totals ??= (async () => {
        const owed = await charges(db, {})
        const paid = await db.selectFrom('payment').select(['member_id', (eb) => eb.fn.sum<string>('cents').as('cents')]).groupBy('member_id').execute()
        const map = new Map<number, number>()
        for (const c of owed) map.set(c.memberId, (map.get(c.memberId) ?? 0) + c.owed)
        for (const p of paid) map.set(p.member_id, (map.get(p.member_id) ?? 0) - Number(p.cents))
        return map
      })())
    }

    /** What one section has waiting for this Scouter: the section is the one "me" is looking at. */
    async function sectionWork(me: Me, totals: () => Promise<Map<number, number>>) {
      const now = new Date()
      let review = null
      if (signsOff(me)) {
        const rows = await db.selectFrom('requirement_mark').innerJoin('member', 'member.id', 'requirement_mark.member_id').innerJoin('requirement', 'requirement.id', 'requirement_mark.requirement_id')
          .select(['member.id', 'member.first_name', 'member.last_name', 'requirement.badge_id']).where('requirement_mark.state', 'in', ['ready', 'claimed']).where('member.status', '=', 'active').where(inSection(db, sectionOf(me)))
          .orderBy('member.last_name').orderBy('member.first_name').execute()
        const by = new Map<number, { memberId: number; name: string; count: number; badgeId: string }>()
        for (const r of rows) by.set(r.id, { memberId: r.id, name: `${r.first_name} ${r.last_name}`.trim(), count: (by.get(r.id)?.count ?? 0) + 1, badgeId: by.get(r.id)?.badgeId ?? r.badge_id })
        review = [...by.values()]
      }

      let events = null
      if (schedules(me)) {
        events = []
        // Coming up within six weeks: an overnight needs an approved form; consent forms still missing.
        const ahead = await db.selectFrom('event').leftJoin('activity_form', 'activity_form.event_id', 'event.id')
          .select(['event.id', 'event.title', 'event.starts_at', 'event.ends_at', 'activity_form.status as form', 'activity_form.needs_consent'])
          .where('event.starts_at', '>', now).where('event.starts_at', '<', new Date(now.getTime() + 42 * 86400000)).where('event.status', '<>', 'cancelled').where(onCalendars([sectionOf(me)])).orderBy('event.starts_at').execute()
        for (const e of ahead) {
          const needs: string[] = []
          const overnight = !!e.ends_at && e.ends_at.getTime() - e.starts_at.getTime() > 16 * 3600000
          if (overnight && !e.form) needs.push('No application form yet')
          else if (e.form === 'draft') needs.push('Application form not submitted')
          else if (e.form === 'returned') needs.push('Application form sent back')
          else if (e.form === 'submitted') needs.push('Application form waiting for approval')
          if (e.needs_consent) {
            const going = await db.selectFrom('event_signup').innerJoin('member', 'member.id', 'event_signup.member_id').select('member.id').where('event_id', '=', e.id).where('answer', '=', 'yes').where('member.kind', '=', 'youth').execute()
            const signed = new Set((await db.selectFrom('consent_form').select('member_id').where('event_id', '=', e.id).execute()).map((c) => c.member_id))
            const missing = going.filter((g) => !signed.has(g.id)).length
            if (missing) needs.push(`${missing} consent ${missing === 1 ? 'form' : 'forms'} missing`)
          }
          if (needs.length) events.push({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(), needs, to: needs[0]!.includes('consent') ? `/events/${e.id}` : `/events/${e.id}/form` })
        }
        // Just past: people said yes, and no attendance was taken.
        const past = await db.selectFrom('event').select(['id', 'title', 'starts_at'])
          .where('starts_at', '<', now).where('starts_at', '>', new Date(now.getTime() - 21 * 86400000)).where('status', '<>', 'cancelled').where(onCalendars([sectionOf(me)]))
          .where((eb) => eb.exists(eb.selectFrom('event_signup').select('member_id').whereRef('event_signup.event_id', '=', 'event.id').where('answer', '=', 'yes')))
          .where((eb) => eb.not(eb.exists(eb.selectFrom('event_attendance').select('member_id').whereRef('event_attendance.event_id', '=', 'event.id')))).orderBy('starts_at', 'desc').execute()
        for (const e of past) events.push({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(), needs: ['Attendance not taken'], to: `/events/${e.id}` })
      }

      let owing = null
      if (handlesMoney(me)) {
        const theirs = new Set((await db.selectFrom('member').select('id').where('status', '=', 'active').where(inSection(db, sectionOf(me))).execute()).map((m) => m.id))
        const due = [...(await totals())].filter(([id, n]) => n > 0 && theirs.has(id)).map(([, n]) => n)
        owing = { people: due.length, cents: due.reduce((a, b) => a + b, 0) }
      }
      return { review, events, owing }
    }

    /** The same for the Scouter's other sections, each named: only what the section in view does not already show. */
    async function elsewhere(me: Me, totals: () => Promise<Map<number, number>>, shown: Set<number>): Promise<Home['elsewhere']> {
      const allowed = new Set((me.sections ?? []).map((s) => s.id))
      const others = (await rosterSections(db, me)).filter((id) => id !== sectionOf(me) && allowed.has(id))
      const out: Home['elsewhere'] = []
      for (const s of (me.sections ?? []).filter((x) => others.includes(x.id))) {
        const there = { ...me, section: s.id }
        const work = await sectionWork(there, totals)
        // An event shared between sections is listed once.
        const events = (work.events ?? []).filter((e) => !shown.has(e.eventId))
        for (const e of events) shown.add(e.eventId)
        const proposals = (await proposalsFor(db, there)).filter((p) => p.toDecide).length
        const row = {
          sectionId: s.id, key: s.key, name: s.name, youth: s.youth,
          review: work.review?.reduce((n, r) => n + r.count, 0) ?? 0,
          events, owing: work.owing?.people ? work.owing : null, proposals,
        }
        if (row.review || row.events.length || row.owing || row.proposals) out.push(row)
      }
      return out
    }

    async function team(me: Me, totals: () => Promise<Map<number, number>>): Promise<Home['team']> {
      if (me.role !== 'leader' && !decidesForms(me)) return null
      const now = new Date()
      const { review, events, owing } = await sectionWork(me, totals)

      const inbox = answersFamilies(me) ? (await threadsFor(db, me)).filter((t) => t.status === 'waiting' && t.started_by_email !== me.email).map((t) => ({ id: t.id, subject: t.subject, from: t.started_by_name })) : null

      const approve = decidesForms(me)
        ? (await db.selectFrom('activity_form').innerJoin('event', 'event.id', 'activity_form.event_id').select(['event.id', 'event.title', 'event.starts_at'])
            .where('activity_form.status', '=', 'submitted')
            // Old forms carried over from ScoutsTracker, never approved there, are not chased.
            .where((eb) => eb.or([eb('activity_form.source', '<>', 'scoutstracker'), eb('event.starts_at', '>', new Date(now.getTime() - 86400000))])).orderBy('event.starts_at').execute())
            .map((e) => ({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString() }))
        : null
      // The commissioner and the committee: Scouter events they have not answered for, and what else waits for them.
      let group = null
      if (decidesForms(me)) {
        const self = (await db.selectFrom('person').select('member_id').where('id', '=', me.id).executeTakeFirst())?.member_id ?? null
        const open = self ? await db.selectFrom('event').selectAll().where('starts_at', '>', now).where('starts_at', '<', new Date(now.getTime() + 60 * 86400000))
          .where('leaders_only', '=', true).where('signups_open', '=', true).where('no_attendance', '=', false).where('status', '<>', 'cancelled')
          .where((eb) => eb.not(eb.exists(eb.selectFrom('event_signup').select('member_id').whereRef('event_signup.event_id', '=', 'event.id').where('event_signup.member_id', '=', self))))
          .orderBy('starts_at').limit(8).execute() : []
        const unread = await db.selectFrom('incident').select((eb) => eb.fn.countAll<string>().as('n')).where('reviewed_at', 'is', null).executeTakeFirstOrThrow()
        group = { invited: open.map((e) => ({ ...facts(e), memberId: self! })), lapsing: (await lapsing(db, sectionOf(me))).length, incidents: Number(unread.n) }
      }
      return { review, events, inbox, owing, approve, group }
    }

    /**
     * Sign-up sheets with places the person or their youth could still take, and events for adults they have
     * not answered for. An adult with no record of their own yet (a parent) counts as one who could.
     */
    async function asked(me: Me) {
      const own = [...(await ownMemberIds(db, me))]
      const mine = own.length ? await db.selectFrom('member').select(['id', 'kind', 'section_id']).where('id', 'in', own).where('status', '=', 'active').execute() : []
      const adult = me.role !== 'youth'
      const youth = mine.filter((m) => m.kind === 'youth')
      const adults = mine.filter((m) => m.kind !== 'youth')
      const now = new Date()
      let q = db.selectFrom('event').select(['id', 'title', 'starts_at', 'ends_at', 'all_day', 'location', 'leaders_only', 'adults_only', 'sections', 'signups_open'])
        .where((eb) => eb.or([eb('ends_at', '>', now), eb.and([eb('ends_at', 'is', null), eb('starts_at', '>', now)])])).where('starts_at', '<', new Date(now.getTime() + 60 * 86400000))
        .where('status', '<>', 'cancelled').where('no_attendance', '=', false).where(onCalendars([...new Set([...eventSections(me), ...youth.map((y) => y.section_id)])]))
      if (!seesLeaderEvents(me)) q = q.where('leaders_only', '=', false)
      if (!adult) q = q.where('adults_only', '=', false)
      const events = await q.orderBy('starts_at').limit(60).execute()
      if (!events.length) return { sheets: [], adultEvents: [] }
      const ids = events.map((e) => e.id)
      const answers = mine.length ? await db.selectFrom('event_signup').select(['event_id', 'member_id', 'answer']).where('event_id', 'in', ids).where('member_id', 'in', mine.map((m) => m.id)).execute() : []
      const said = (event: number, member: number) => answers.find((a) => a.event_id === event && a.member_id === member)?.answer
      const shifts = await db.selectFrom('event_shift').select(['id', 'event_id', 'title', 'wanted', 'audience']).where('event_id', 'in', ids).where('wanted', '>', 0).orderBy('starts_at').orderBy('id').execute()
      const on = shifts.length ? await db.selectFrom('event_shift_signup').select(['shift_id', 'member_id', 'assigned']).where('shift_id', 'in', shifts.map((s) => s.id)).execute() : []
      const sheets = []
      for (const e of events) {
        const theirs = shifts.filter((s) => s.event_id === e.id)
        if (!theirs.length) continue
        // Those of the family who could take a place: not a youth at an adults' event, and nobody who said no.
        const noYouth = e.leaders_only || e.adults_only
        const couldYouth = !noYouth && youth.some((y) => e.sections.includes(y.section_id) && said(e.id, y.id) !== 'no')
        const couldAdult = adult && (adults.length ? adults.some((a) => said(e.id, a.id) !== 'no') : !e.leaders_only)
        if (theirs.some((s) => on.some((o) => o.shift_id === s.id && mine.some((m) => m.id === o.member_id)))) continue
        const open = theirs.map((s) => ({ title: s.title, left: s.wanted - on.filter((o) => o.shift_id === s.id && o.assigned).length, audience: s.audience }))
          .filter((s) => s.left > 0 && ((s.audience !== 'adults' && couldYouth) || (s.audience !== 'youth' && couldAdult)))
        if (open.length) sheets.push({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(), open: open.length, first: open.slice(0, 3).map((s) => ({ title: s.title, left: s.left })) })
      }
      const adultEvents = adult
        ? events.filter((e) => e.adults_only && e.signups_open && (adults.length ? adults.some((a) => !said(e.id, a.id)) : true))
            .map((e) => ({ eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(), endsAt: e.ends_at?.toISOString() ?? null, allDay: e.all_day, location: e.location }))
        : []
      return { sheets: sheets.slice(0, 5), adultEvents: adultEvents.slice(0, 5) }
    }

    app.get('/api/home', { schema: { response: { 200: Home } } }, async (req) => {
      const me = req.me!
      const replies = seesRoster(me) && answersFamilies(me) ? [] : (await threadsFor(db, me)).filter((t) => t.status === 'answered').map((t) => ({ id: t.id, subject: t.subject }))
      const totals = balances()
      const mine = await team(me, totals)
      return { ...(await family(me)), ...(await asked(me)), replies, proposals: await proposalsFor(db, me), team: mine, elsewhere: mine ? await elsewhere(me, totals, new Set(mine.events?.map((e) => e.eventId))) : [] }
    })
  }
}
