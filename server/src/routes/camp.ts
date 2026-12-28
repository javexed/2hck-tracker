// A camp's plan: the timetable, who is on which duty, the menu and what to
// bring. Everyone who sees the event reads it. Those who run the calendar
// change it; a scout suggests a block or a change, and a leader agrees to it.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely, type Selectable } from 'kysely'
import { CampBlockInput, CampListsInput, CampPlan, Problem, type Me } from 'shared'
import type { CampBlockTable, Database } from '../db.js'
import { audit, onCalendars, ownMemberIds, schedules, sectionOf, seesLeaderEvents } from '../rules.js'

const torontoDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(d)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400_000)

/** A scout puts ideas forward; they count once a leader agrees. */
const suggests = (me: Me) => me.role === 'youth'

export function campRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const BlockId = Type.Object({ id: Type.Integer({ minimum: 1 }), blockId: Type.Integer({ minimum: 1 }) })
    const Done = Type.Object({ id: Type.Integer() })

    /** The event, when this person may see it. */
    async function seen(me: Me, id: number) {
      const e = await db.selectFrom('event').select(['id', 'title', 'starts_at', 'ends_at', 'all_day', 'location', 'leaders_only']).where('id', '=', id).executeTakeFirst()
      return e && (!e.leaders_only || seesLeaderEvents(me)) ? e : undefined
    }

    /** Only requirements that exist are kept. */
    async function known(ids: string[]) {
      const unique = [...new Set(ids)]
      if (!unique.length) return []
      return (await db.selectFrom('requirement').select('id').where('id', 'in', unique).execute()).map((r) => r.id)
    }

    /** What a block works toward counts for the event too: its badge work and Program Areas. */
    async function lift(eventId: number, blocks: { area: string; requirement_ids: string[] }[]) {
      const reqs = [...new Set(blocks.flatMap((b) => b.requirement_ids))]
      const areas = [...new Set(blocks.map((b) => b.area).filter(Boolean))]
      if (!reqs.length && !areas.length) return
      await db.updateTable('event').set({
        requirement_ids: sql<string[]>`array(select distinct unnest(requirement_ids || ${reqs}::text[]))`,
        areas: sql<string[]>`array(select distinct unnest(areas || ${areas}::text[]))`,
        updated_at: new Date(),
      }).where('id', '=', eventId).execute()
    }

    const columns = async (b: CampBlockInput) => ({
      day: b.day, starts: b.starts, ends: b.ends, kind: b.kind, title: b.title.trim(), notes: b.notes.trim(), lead: b.lead.trim(),
      menu: b.kind === 'meal' ? b.menu.trim() : '', shopping: b.kind === 'meal' ? b.shopping.trim() : '',
      area: b.area, requirement_ids: await known(b.requirementIds),
    })

    app.get('/api/events/:id/camp', { schema: { params: Id, response: { 200: CampPlan, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const e = await seen(me, req.params.id)
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const edit = schedules(me)
      const rows = await db.selectFrom('camp_block').selectAll().where('event_id', '=', e.id).orderBy('day').orderBy('starts').orderBy('id').execute()
      const reqIds = [...new Set(rows.flatMap((r) => r.requirement_ids))]
      const reqs = reqIds.length
        ? await db.selectFrom('requirement').innerJoin('badge', 'badge.id', 'requirement.badge_id').select(['requirement.id', 'requirement.badge_id', 'requirement.code', 'badge.name']).where('requirement.id', 'in', reqIds).orderBy('badge.name').orderBy('requirement.position').execute()
        : []
      const plan = await db.selectFrom('camp_plan').selectAll().where('event_id', '=', e.id).executeTakeFirst()
      const going = await db.selectFrom('event_signup').innerJoin('member', 'member.id', 'event_signup.member_id').select(['member.kind', (eb) => eb.fn.countAll<string>().as('n')])
        .where('event_signup.event_id', '=', e.id).where('event_signup.answer', '=', 'yes').groupBy('member.kind').execute()
      const youth = e.leaders_only ? 0 : Number(going.find((g) => g.kind === 'youth')?.n ?? 0)
      const fills = edit || suggests(me)
      const names = fills
        ? await db.selectFrom('event_signup').innerJoin('member', 'member.id', 'event_signup.member_id').select(['member.kind', 'member.first_name', 'member.last_name'])
            .where('event_signup.event_id', '=', e.id).where('event_signup.answer', '=', 'yes').orderBy('member.first_name').orderBy('member.last_name').execute()
        : []
      const full = (m: { first_name: string; last_name: string }) => `${m.first_name} ${m.last_name}`.trim()
      // A family sees the tent and the ride their own youth is in, not the whole list.
      let mine: Set<string> | null = null
      if (!fills && !seesLeaderEvents(me)) {
        const ids = [...(await ownMemberIds(db, me))]
        mine = new Set(ids.length ? (await db.selectFrom('member').select(['first_name', 'last_name']).where('id', 'in', ids).execute()).map(full) : [])
      }
      const own = <T extends { who: string[] }>(list: T[]) => (mine ? list.filter((x) => x.who.some((w) => mine!.has(w))) : list)
      const firstDay = torontoDay(e.starts_at)
      const span = Math.min(31, Math.max(1, daysBetween(firstDay, torontoDay(e.ends_at ?? e.starts_at)) + 1))
      const sources = edit
        ? await db.selectFrom('event').select(['id', 'title', 'starts_at']).where('id', '!=', e.id).where(onCalendars([sectionOf(me)]))
            .where((eb) => eb.exists(eb.selectFrom('camp_block').select('camp_block.id').whereRef('camp_block.event_id', '=', 'event.id').where('camp_block.status', '=', 'agreed')))
            .orderBy('starts_at', 'desc').limit(30).execute()
        : []
      return {
        event: { id: e.id, title: e.title, startsAt: e.starts_at.toISOString(), endsAt: e.ends_at ? e.ends_at.toISOString() : null, allDay: e.all_day, location: e.location },
        firstDay,
        days: Math.max(span, ...rows.map((r) => r.day + 1)),
        blocks: rows.map((r) => ({
          id: r.id, day: r.day, starts: r.starts, ends: r.ends, kind: r.kind, title: r.title, notes: r.notes, lead: r.lead, menu: r.menu, shopping: r.shopping, area: r.area,
          requirements: reqs.filter((q) => r.requirement_ids.includes(q.id)).map((q) => ({ id: q.id, badgeId: q.badge_id, badgeName: q.name, code: q.code })),
          status: r.status, replaces: r.replaces, by: r.status === 'suggested' ? r.by_name : '', mine: r.by_person === me.id,
        })),
        roster: plan?.roster ?? [], gearPersonal: plan?.gear_personal ?? [], gearTroop: plan?.gear_troop ?? [],
        tents: own(plan?.tents ?? []), rides: own(plan?.rides ?? []),
        goingNames: { youth: e.leaders_only ? [] : names.filter((n) => n.kind === 'youth').map(full), adults: names.filter((n) => n.kind !== 'youth').map(full) },
        going: { youth, adults: going.filter((g) => g.kind !== 'youth').reduce((n, g) => n + Number(g.n), 0) },
        patrols: fills ? (await db.selectFrom('patrol').select('name').where('section_id', '=', sectionOf(me)).orderBy('name').execute()).map((p) => p.name) : [],
        sources: sources.map((s) => ({ id: s.id, title: s.title, startsAt: s.starts_at.toISOString() })),
        may: { edit, suggest: suggests(me), lists: fills },
      }
    })

    // A leader's block is on the timetable at once; a scout's is a suggestion.
    app.post('/api/events/:id/camp/blocks', { schema: { params: Id, body: CampBlockInput, response: { 201: Done, 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const e = await seen(me, req.params.id)
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const leader = schedules(me)
      if (!leader && !suggests(me)) return reply.code(403).send({ error: 'not allowed' })
      const replaces = req.body.replaces ?? null
      if (replaces !== null) {
        if (leader) return reply.code(400).send({ error: 'change the block itself' })
        const target = await db.selectFrom('camp_block').select('id').where('id', '=', replaces).where('event_id', '=', e.id).where('status', '=', 'agreed').executeTakeFirst()
        if (!target) return reply.code(400).send({ error: 'no such block to change' })
      }
      const values = await columns(req.body)
      const made = await db.insertInto('camp_block').values({ ...values, event_id: e.id, status: leader ? 'agreed' : 'suggested', replaces, by_person: me.id, by_name: me.name }).returning('id').executeTakeFirstOrThrow()
      if (leader) await lift(e.id, [values])
      await audit(db, me, leader ? 'camp plan changed' : 'camp plan suggestion', { event: e.id, block: made.id, title: values.title })
      return reply.code(201).send({ id: made.id })
    })

    /** The block, when this person may change it: a leader any, a scout their own suggestion. */
    async function changeable(me: Me, eventId: number, blockId: number): Promise<Selectable<CampBlockTable> | 403 | 404> {
      if (!(await seen(me, eventId))) return 404
      const b = await db.selectFrom('camp_block').selectAll().where('id', '=', blockId).where('event_id', '=', eventId).executeTakeFirst()
      if (!b) return 404
      if (schedules(me)) return b
      return suggests(me) && b.status === 'suggested' && b.by_person === me.id ? b : 403
    }
    const refused = (code: 403 | 404) => ({ error: code === 403 ? 'not allowed' : 'no such block' })

    app.put('/api/events/:id/camp/blocks/:blockId', { schema: { params: BlockId, body: CampBlockInput, response: { 200: Done, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const b = await changeable(me, req.params.id, req.params.blockId)
      if (typeof b === 'number') return reply.code(b).send(refused(b))
      const values = await columns(req.body)
      await db.updateTable('camp_block').set(values).where('id', '=', b.id).execute()
      if (b.status === 'agreed') await lift(b.event_id, [values])
      await audit(db, me, b.status === 'agreed' ? 'camp plan changed' : 'camp plan suggestion', { event: b.event_id, block: b.id, title: values.title })
      return { id: b.id }
    })

    // Taking a block off, declining a suggestion, or a scout withdrawing their own.
    app.delete('/api/events/:id/camp/blocks/:blockId', { schema: { params: BlockId, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const b = await changeable(me, req.params.id, req.params.blockId)
      if (typeof b === 'number') return reply.code(b).send(refused(b))
      await db.deleteFrom('camp_block').where('id', '=', b.id).execute()
      await audit(db, me, b.status === 'agreed' ? 'camp plan changed' : 'camp plan suggestion removed', { event: b.event_id, block: b.id, title: b.title })
      return reply.code(204).send(null)
    })

    // A leader agrees to a suggestion: a new block joins the timetable, a suggested change takes the place of the block it is about.
    app.post('/api/events/:id/camp/blocks/:blockId/accept', { schema: { params: BlockId, response: { 200: Done, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send({ error: 'not allowed' })
      const b = await changeable(me, req.params.id, req.params.blockId)
      if (typeof b === 'number') return reply.code(b).send(refused(b))
      if (b.status !== 'suggested') return reply.code(409).send({ error: 'already on the timetable' })
      let kept = b.id
      if (b.replaces !== null) {
        kept = b.replaces
        await db.transaction().execute(async (trx) => {
          await trx.updateTable('camp_block').set({ day: b.day, starts: b.starts, ends: b.ends, kind: b.kind, title: b.title, notes: b.notes, lead: b.lead, menu: b.menu, shopping: b.shopping, area: b.area, requirement_ids: b.requirement_ids }).where('id', '=', b.replaces!).execute()
          await trx.deleteFrom('camp_block').where('id', '=', b.id).execute()
        })
      } else await db.updateTable('camp_block').set({ status: 'agreed' }).where('id', '=', b.id).execute()
      await lift(b.event_id, [b])
      await audit(db, me, 'camp plan suggestion agreed', { event: b.event_id, block: kept, title: b.title, from: b.by_name })
      return { id: kept }
    })

    app.put('/api/events/:id/camp/lists', { schema: { params: Id, body: CampListsInput, response: { 200: Done, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      // Scouts fill in duties and what to bring; who sleeps and rides where is the Scouters' to set.
      const leader = schedules(me)
      if (!leader && !suggests(me)) return reply.code(403).send({ error: 'not allowed' })
      const e = await seen(me, req.params.id)
      if (!e) return reply.code(404).send({ error: 'no such event' })
      const names = (who: string[]) => [...new Set(who.map((w) => w.trim()).filter(Boolean))]
      const lists = {
        ...(leader && req.body.tents ? { tents: JSON.stringify(req.body.tents.map((t) => ({ name: t.name.trim(), who: names(t.who) }))) } : {}),
        ...(leader && req.body.rides ? { rides: JSON.stringify(req.body.rides.map((r) => ({ driver: r.driver.trim(), seats: r.seats, who: names(r.who), note: r.note.trim() }))) } : {}),
        roster: JSON.stringify(req.body.roster.map((d) => ({ duty: d.duty.trim(), who: d.who.map((w) => w.trim()) }))),
        gear_personal: JSON.stringify(req.body.gearPersonal.map((g) => g.trim()).filter(Boolean)),
        gear_troop: JSON.stringify(req.body.gearTroop.map((g) => ({ item: g.item.trim(), who: g.who.trim(), packed: g.packed }))),
      }
      await db.insertInto('camp_plan').values({ event_id: e.id, ...lists }).onConflict((c) => c.column('event_id').doUpdateSet({ ...lists, updated_at: new Date() })).execute()
      await audit(db, me, 'camp plan changed', { event: e.id, lists: true, by: me.role })
      return { id: e.id }
    })

    // Starting from an earlier camp: its timetable, duties and lists, when this one has none yet.
    app.post('/api/events/:id/camp/copy', { schema: { params: Id, body: Type.Object({ from: Type.Integer({ minimum: 1 }) }), response: { 200: Done, 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send({ error: 'not allowed' })
      const e = await seen(me, req.params.id)
      if (!e) return reply.code(404).send({ error: 'no such event' })
      if (req.body.from === e.id) return reply.code(400).send({ error: 'choose another camp' })
      const blocks = await db.selectFrom('camp_block').selectAll().where('event_id', '=', req.body.from).where('status', '=', 'agreed').execute()
      const lists = await db.selectFrom('camp_plan').selectAll().where('event_id', '=', req.body.from).executeTakeFirst()
      if (!blocks.length && !lists) return reply.code(400).send({ error: 'that camp has no plan' })
      const here = await db.selectFrom('camp_block').select('id').where('event_id', '=', e.id).where('status', '=', 'agreed').limit(1).execute()
      const own = await db.selectFrom('camp_plan').select('event_id').where('event_id', '=', e.id).executeTakeFirst()
      if (here.length || own) return reply.code(409).send({ error: 'this camp already has a plan' })
      await db.transaction().execute(async (trx) => {
        if (blocks.length)
          await trx.insertInto('camp_block').values(blocks.map((b) => ({
            event_id: e.id, day: b.day, starts: b.starts, ends: b.ends, kind: b.kind, title: b.title, notes: b.notes, lead: b.lead, menu: b.menu, shopping: b.shopping,
            area: b.area, requirement_ids: b.requirement_ids, by_person: me.id, by_name: me.name,
          }))).execute()
        if (lists)
          await trx.insertInto('camp_plan').values({
            event_id: e.id, roster: JSON.stringify(lists.roster), gear_personal: JSON.stringify(lists.gear_personal),
            gear_troop: JSON.stringify(lists.gear_troop.map((g) => ({ ...g, packed: false }))),
          }).execute()
      })
      await lift(e.id, blocks)
      await audit(db, me, 'camp plan copied', { event: e.id, from: req.body.from, blocks: blocks.length })
      return { id: e.id }
    })
  }
}
