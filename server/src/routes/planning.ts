// Planning tools: a task board and campfire programmes for the section in view, and activity ideas shared
// by the whole group. Scouters who see the roster use them; the commissioner and the committee may read.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { CampfireInput, IdeaInput, Planning, Problem, TaskInput, type CampfireItem, type Me } from 'shared'
import type { Database } from '../db.js'
import { audit, decidesForms, inSection, onCalendars, sectionOf, seesRoster } from '../rules.js'

export function planningRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }
    const gone = { error: 'no longer there' }
    const day = (d: string | null) => (d ? String(d).slice(0, 10) : null)

    async function all(me: Me) {
      const section = sectionOf(me)
      const tasks = await db.selectFrom('task').leftJoin('event', 'event.id', 'task.event_id').selectAll('task').select('event.title as event_title').where('task.section_id', '=', section)
        // Finished tasks drop off the board after a month.
        .where((eb) => eb.or([eb('task.status', '!=', 'done'), eb('task.done_at', '>', new Date(Date.now() - 30 * 86400000))])).orderBy('task.due_on', (ob) => ob.asc().nullsLast()).orderBy('task.id').execute()
      const ideas = await db.selectFrom('activity_idea').selectAll().orderBy('title').execute()
      const campfires = await db.selectFrom('campfire').leftJoin('event', 'event.id', 'campfire.event_id').selectAll('campfire').select('event.title as event_title').where('campfire.section_id', '=', section).orderBy('campfire.updated_at', 'desc').execute()
      const events = await db.selectFrom('event').select(['id', 'title', 'starts_at']).where(onCalendars([section])).where('status', '!=', 'cancelled').where('starts_at', '>', new Date(Date.now() - 30 * 86400000)).orderBy('starts_at').limit(80).execute()
      const scouters = await db.selectFrom('member').select(['first_name', 'last_name']).where('kind', '=', 'leader').where('status', '=', 'active').where(inSection(db, section)).orderBy('first_name').execute()
      return {
        tasks: tasks.map((t) => ({ id: t.id, title: t.title, notes: t.notes, who: t.who, dueOn: day(t.due_on), status: t.status, eventId: t.event_id, eventTitle: t.event_title ?? '', createdBy: t.created_by })),
        ideas: ideas.map((i) => ({ id: i.id, title: i.title, description: i.description, area: i.area, minutes: i.minutes, place: i.place, materials: i.materials, addedBy: i.added_by, starter: i.starter })),
        campfires: campfires.map((c) => ({ id: c.id, title: c.title, eventId: c.event_id, eventTitle: c.event_title ?? '', heldOn: day(c.held_on), notes: c.notes, items: c.items as CampfireItem[], createdBy: c.created_by })),
        events: events.map((e) => ({ id: e.id, title: e.title, startsAt: e.starts_at.toISOString() })),
        scouters: scouters.map((m) => `${m.first_name} ${m.last_name}`.trim()),
        may: { change: seesRoster(me) },
      }
    }
    /** An event of this section's calendar, or none. */
    const eventOf = async (me: Me, id: number | null) => (id && (await db.selectFrom('event').select('id').where('id', '=', id).where(onCalendars([sectionOf(me)])).executeTakeFirst()) ? id : null)

    app.get('/api/planning', { schema: { response: { 200: Planning, 403: Problem } } }, async (req, reply) => (seesRoster(req.me!) || decidesForms(req.me!) ? all(req.me!) : reply.code(403).send(no)))

    // Tasks.
    const task = async (me: Me, b: TaskInput) => ({ title: b.title.trim(), notes: b.notes.trim(), who: b.who.trim(), due_on: b.dueOn, status: b.status, event_id: await eventOf(me, b.eventId), done_at: b.status === 'done' ? new Date() : null })
    app.post('/api/tasks', { schema: { body: TaskInput, response: { 201: Planning, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      const row = await db.insertInto('task').values({ ...(await task(me, req.body)), section_id: sectionOf(me), created_by: me.name }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'task added', { task: row.id })
      return reply.code(201).send(await all(me))
    })
    app.put('/api/tasks/:id', { schema: { params: Id, body: TaskInput, response: { 200: Planning, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      const before = await db.selectFrom('task').select(['status', 'done_at']).where('id', '=', req.params.id).where('section_id', '=', sectionOf(me)).executeTakeFirst()
      if (!before) return reply.code(404).send(gone)
      const set = await task(me, req.body)
      // Done stays dated from when it was first ticked.
      await db.updateTable('task').set({ ...set, done_at: set.status === 'done' ? before.done_at ?? set.done_at : null }).where('id', '=', req.params.id).execute()
      if (before.status !== set.status) await audit(db, me, 'task moved', { task: req.params.id, status: set.status })
      return all(me)
    })
    app.delete('/api/tasks/:id', { schema: { params: Id, response: { 200: Planning, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      if (!(await db.deleteFrom('task').where('id', '=', req.params.id).where('section_id', '=', sectionOf(me)).returning('id').executeTakeFirst())) return reply.code(404).send(gone)
      await audit(db, me, 'task removed', { task: req.params.id })
      return all(me)
    })

    // Activity ideas: the group's.
    const idea = (b: IdeaInput) => ({ title: b.title.trim(), description: b.description.trim(), area: b.area, minutes: b.minutes, place: b.place, materials: b.materials.trim() })
    app.post('/api/ideas', { schema: { body: IdeaInput, response: { 201: Planning, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      const row = await db.insertInto('activity_idea').values({ ...idea(req.body), added_by: me.name }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'activity idea added', { idea: row.id })
      return reply.code(201).send(await all(me))
    })
    app.put('/api/ideas/:id', { schema: { params: Id, body: IdeaInput, response: { 200: Planning, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      if (!(await db.updateTable('activity_idea').set(idea(req.body)).where('id', '=', req.params.id).returning('id').executeTakeFirst())) return reply.code(404).send(gone)
      return all(me)
    })
    app.delete('/api/ideas/:id', { schema: { params: Id, response: { 200: Planning, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      if (!(await db.deleteFrom('activity_idea').where('id', '=', req.params.id).returning('id').executeTakeFirst())) return reply.code(404).send(gone)
      await audit(db, me, 'activity idea removed', { idea: req.params.id })
      return all(me)
    })

    // Campfire programmes.
    const campfire = async (me: Me, b: CampfireInput) => ({ title: b.title.trim(), event_id: await eventOf(me, b.eventId), held_on: b.heldOn, notes: b.notes.trim(), items: JSON.stringify(b.items.map((i) => ({ ...i, title: i.title.trim(), who: i.who.trim(), notes: i.notes.trim() }))), updated_at: new Date() })
    app.post('/api/campfires', { schema: { body: CampfireInput, response: { 201: Planning, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      const row = await db.insertInto('campfire').values({ ...(await campfire(me, req.body)), section_id: sectionOf(me), created_by: me.name }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'campfire programme added', { campfire: row.id })
      return reply.code(201).send(await all(me))
    })
    app.put('/api/campfires/:id', { schema: { params: Id, body: CampfireInput, response: { 200: Planning, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      if (!(await db.updateTable('campfire').set(await campfire(me, req.body)).where('id', '=', req.params.id).where('section_id', '=', sectionOf(me)).returning('id').executeTakeFirst())) return reply.code(404).send(gone)
      return all(me)
    })
    app.delete('/api/campfires/:id', { schema: { params: Id, response: { 200: Planning, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      if (!(await db.deleteFrom('campfire').where('id', '=', req.params.id).where('section_id', '=', sectionOf(me)).returning('id').executeTakeFirst())) return reply.code(404).send(gone)
      await audit(db, me, 'campfire programme removed', { campfire: req.params.id })
      return all(me)
    })
  }
}
