// The Group's and each section's papers (minutes, financial statements, plans) and gear list:
// what lets a group carry on when volunteers change. Scouters who see the roster read them;
// those who administer, the Commissioner and the Committee file them. Some papers are for the Committee only.
import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { approves, EquipmentInput, FILE_MAX_BYTES, Problem, RecordAudience, RecordKind, Records, type Me } from 'shared'
import type { Database } from '../db.js'
import { audit, decidesForms, has, schedules, sectionOf, seesRoster } from '../rules.js'
import { fileType } from './files.js'

export function recordsRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: FILE_MAX_BYTES }, (_req, body, done) => done(null, body))
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }
    const reads = (me: Me) => seesRoster(me) || decidesForms(me)
    const files = (me: Me) => has(me, 'administer') || approves(me.role)
    const keepsGear = (me: Me) => files(me) || schedules(me)
    const mine = (me: Me) => (me.sections ?? []).map((s) => s.id)

    async function all(me: Me) {
      let q = db.selectFrom('record').innerJoin('file', 'file.id', 'record.file_id')
        .select(['record.id', 'record.kind', 'record.title', 'record.on_day', 'record.file_name', 'file.type', 'file.bytes', 'record.audience', 'record.added_by'])
        .where('record.section_id', '=', sectionOf(me)).orderBy('record.on_day', 'desc').orderBy('record.id', 'desc')
      if (!files(me)) q = q.where('record.audience', '=', 'leaders')
      const gear = await db.selectFrom('equipment').selectAll().where('section_id', '=', sectionOf(me)).orderBy('name').execute()
      return {
        documents: (await q.execute()).map((d) => ({ id: d.id, kind: d.kind, title: d.title, onDay: String(d.on_day).slice(0, 10), fileName: d.file_name, type: d.type, bytes: d.bytes, audience: d.audience, addedBy: d.added_by })),
        equipment: gear.map((g) => ({ id: g.id, name: g.name, quantity: g.quantity, condition: g.condition, location: g.location, notes: g.notes, updatedBy: g.updated_by, updatedAt: g.updated_at.toISOString() })),
        may: { file: files(me), committee: files(me), gear: keepsGear(me) },
      }
    }

    app.get('/api/records', { schema: { response: { 200: Records, 403: Problem } } }, async (req, reply) => (reads(req.me!) ? all(req.me!) : reply.code(403).send(no)))

    app.get('/api/records/:id/file', { schema: { params: Id } }, async (req, reply) => {
      const me = req.me!
      const d = await db.selectFrom('record').innerJoin('file', 'file.id', 'record.file_id').select(['record.file_name', 'record.audience', 'record.section_id', 'file.type', 'file.data']).where('record.id', '=', req.params.id).executeTakeFirst()
      if (!d || !reads(me) || !mine(me).includes(d.section_id) || (d.audience === 'committee' && !files(me))) return reply.code(404).send({ error: 'no such file' })
      // Always a download, never shown in the tracker's own page.
      return reply.header('content-type', d.type).header('x-content-type-options', 'nosniff')
        .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(d.file_name)}`).header('cache-control', 'private, no-store').send(d.data)
    })

    app.post('/api/records', {
      bodyLimit: FILE_MAX_BYTES,
      schema: {
        querystring: Type.Object({ name: Type.String({ minLength: 1, maxLength: 150 }), title: Type.String({ minLength: 1, maxLength: 150 }), kind: RecordKind, onDay: Type.String({ format: 'date' }), audience: Type.Optional(RecordAudience) }),
        response: { 201: Records, 400: Problem, 403: Problem },
      },
    }, async (req, reply) => {
      const me = req.me!
      if (!files(me)) return reply.code(403).send(no)
      const data = req.body
      if (!Buffer.isBuffer(data) || !data.length) return reply.code(400).send({ error: 'no file' })
      const name = req.query.name.replace(/[\\/\u0000-\u001f]/g, ' ').trim()
      const type = fileType(data, name)
      if (!type) return reply.code(400).send({ error: 'PDF, Word, Excel, PNG or JPEG files only' })
      const sha256 = createHash('sha256').update(data).digest('hex')
      const file = (await db.selectFrom('file').select('id').where('sha256', '=', sha256).executeTakeFirst())
        ?? (await db.insertInto('file').values({ sha256, type, bytes: data.length, data }).returning('id').executeTakeFirstOrThrow())
      const { id } = await db.insertInto('record').values({
        section_id: sectionOf(me), kind: req.query.kind, title: req.query.title.trim(), on_day: req.query.onDay, file_id: file.id, file_name: name, audience: req.query.audience ?? 'leaders', added_by: me.name,
      }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'record filed', { record: id, kind: req.query.kind, bytes: data.length })
      return reply.code(201).send(await all(me))
    })

    app.delete('/api/records/:id', { schema: { params: Id, response: { 200: Records, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!files(me)) return reply.code(403).send(no)
      const gone = await db.deleteFrom('record').where('id', '=', req.params.id).where('section_id', 'in', mine(me)).returning(['title', 'file_id']).executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such record' })
      // The bytes go too when nothing else uses them.
      await db.deleteFrom('file').where('id', '=', gone.file_id)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('record').select('id').whereRef('record.file_id', '=', 'file.id'))))
        .where((eb) => eb.not(eb.exists(eb.selectFrom('event_file').select('file_id').whereRef('event_file.file_id', '=', 'file.id')))).execute()
      await audit(db, me, 'record removed', { record: req.params.id, title: gone.title })
      return all(me)
    })

    const gear = (b: EquipmentInput, me: Me) => ({ name: b.name.trim(), quantity: b.quantity, condition: b.condition, location: b.location.trim(), notes: b.notes.trim(), updated_by: me.name, updated_at: new Date() })
    app.post('/api/equipment', { schema: { body: EquipmentInput, response: { 201: Records, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsGear(me)) return reply.code(403).send(no)
      const { id } = await db.insertInto('equipment').values({ section_id: sectionOf(me), ...gear(req.body, me) }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'equipment added', { equipment: id, name: req.body.name })
      return reply.code(201).send(await all(me))
    })
    app.put('/api/equipment/:id', { schema: { params: Id, body: EquipmentInput, response: { 200: Records, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsGear(me)) return reply.code(403).send(no)
      const row = await db.updateTable('equipment').set(gear(req.body, me)).where('id', '=', req.params.id).where('section_id', 'in', mine(me)).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such item' })
      await audit(db, me, 'equipment changed', { equipment: row.id })
      return all(me)
    })
    app.delete('/api/equipment/:id', { schema: { params: Id, response: { 200: Records, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsGear(me)) return reply.code(403).send(no)
      const gone = await db.deleteFrom('equipment').where('id', '=', req.params.id).where('section_id', 'in', mine(me)).returning('name').executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such item' })
      await audit(db, me, 'equipment removed', { equipment: req.params.id, name: gone.name })
      return all(me)
    })
  }
}
