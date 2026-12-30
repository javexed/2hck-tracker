// The Group's and each section's papers (minutes, financial statements, plans) and gear list:
// what lets a group carry on when volunteers change. Scouters who see the roster read them;
// those who administer, the Commissioner and the Committee file them. Some papers are for the Committee only.
import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely } from 'kysely'
import { approves, Seacan, SeacanInInput, SeacanOutInput, EquipmentInput, FILE_MAX_BYTES, Problem, RecordAudience, RecordKind, Records, type Me } from 'shared'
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
    // Any Scouter who sees the roster keeps the gear list.
    const keepsGear = (me: Me) => files(me) || schedules(me) || seesRoster(me)
    const mine = (me: Me) => (me.sections ?? []).map((s) => s.id)

    async function all(me: Me) {
      let q = db.selectFrom('record').innerJoin('file', 'file.id', 'record.file_id')
        .select(['record.id', 'record.kind', 'record.title', 'record.on_day', 'record.file_name', 'file.type', 'file.bytes', 'record.audience', 'record.added_by'])
        .where('record.section_id', '=', sectionOf(me)).orderBy('record.on_day', 'desc').orderBy('record.id', 'desc')
      if (!files(me)) q = q.where('record.audience', '=', 'leaders')
      const gear = await db.selectFrom('equipment').selectAll().where('section_id', '=', sectionOf(me)).orderBy('name').execute()
      return {
        documents: (await q.execute()).map((d) => ({ id: d.id, kind: d.kind, title: d.title, onDay: String(d.on_day).slice(0, 10), fileName: d.file_name, type: d.type, bytes: d.bytes, audience: d.audience, addedBy: d.added_by })),
        equipment: gear.map((g) => ({ id: g.id, name: g.name, quantity: g.quantity, condition: g.condition, location: g.location, notes: g.notes, inSeacan: g.in_seacan, updatedBy: g.updated_by, updatedAt: g.updated_at.toISOString() })),
        may: { file: files(me), committee: files(me), gear: keepsGear(me), seacan: has(me, 'senior') || files(me) },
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

    // The seacan: what the Group shares. Every Scouter who sees a roster sees it, takes things out for the section in view and brings them back.
    const GROUP = 6
    // The list itself is kept by Senior Scouters, the Commissioner and the Committee.
    const keepsSeacan = (me: Me) => has(me, 'senior') || files(me)
    async function seacan(me: Me) {
      const names = new Map((await db.selectFrom('section').select(['id', 'name']).execute()).map((x) => [x.id, x.name]))
      const items = await db.selectFrom('equipment').selectAll().where('in_seacan', '=', true).orderBy('name').execute()
      const loans = items.length ? await db.selectFrom('equipment_loan').selectAll().where('returned_at', 'is', null).where('equipment_id', 'in', items.map((i) => i.id)).orderBy('taken_at').execute() : []
      const keeps = (section: number) => keepsSeacan(me) && (section === GROUP || mine(me).includes(section) || files(me))
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
      return {
        items: items.map((i) => ({
          id: i.id, name: i.name, quantity: i.quantity, out: loans.filter((l) => l.equipment_id === i.id).reduce((n, l) => n + l.quantity, 0), condition: i.condition, location: i.location, notes: i.notes,
          owner: names.get(i.section_id) ?? '', mine: keeps(i.section_id),
        })),
        loans: loans.map((l) => {
          const item = items.find((i) => i.id === l.equipment_id)!
          const dueOn = l.due_on ? String(l.due_on).slice(0, 10) : null
          return { id: l.id, itemId: item.id, name: item.name, quantity: l.quantity, section: names.get(l.section_id) ?? '', purpose: l.purpose, takenBy: l.taken_by, takenOn: l.taken_at.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }), dueOn, overdue: !!dueOn && dueOn < today, mine: mine(me).includes(l.section_id) || keeps(item.section_id) }
        }),
        section: names.get(sectionOf(me)) ?? '',
        may: { use: keepsGear(me), keep: keepsSeacan(me) },
      }
    }
    app.get('/api/seacan', { schema: { response: { 200: Seacan, 403: Problem } } }, async (req, reply) => (reads(req.me!) ? seacan(req.me!) : reply.code(403).send(no)))
    // Straight into the seacan: owned by the Group.
    app.post('/api/seacan', { schema: { body: EquipmentInput, response: { 201: Seacan, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsSeacan(me)) return reply.code(403).send(no)
      const { id } = await db.insertInto('equipment').values({ section_id: GROUP, in_seacan: true, ...gear(req.body, me) }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'seacan item added', { equipment: id, name: req.body.name })
      return reply.code(201).send(await seacan(me))
    })
    app.put('/api/seacan/:id', { schema: { params: Id, body: EquipmentInput, response: { 200: Seacan, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsSeacan(me)) return reply.code(403).send(no)
      const row = await db.updateTable('equipment').set(gear(req.body, me)).where('id', '=', req.params.id).where('in_seacan', '=', true).where('section_id', '=', GROUP).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such item' })
      await audit(db, me, 'seacan item changed', { equipment: row.id })
      return seacan(me)
    })
    app.delete('/api/seacan/:id', { schema: { params: Id, response: { 200: Seacan, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsSeacan(me)) return reply.code(403).send(no)
      if (await db.selectFrom('equipment_loan').select('id').where('equipment_id', '=', req.params.id).where('returned_at', 'is', null).executeTakeFirst()) return reply.code(409).send({ error: 'Some of it is out. It can be removed once it is back.' })
      const gone = await db.deleteFrom('equipment').where('id', '=', req.params.id).where('in_seacan', '=', true).where('section_id', '=', GROUP).returning('name').executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such item' })
      await audit(db, me, 'seacan item removed', { equipment: req.params.id, name: gone.name })
      return seacan(me)
    })
    // A section puts its own gear in the seacan, or takes it back when none of it is out.
    app.put('/api/equipment/:id/seacan', { schema: { params: Id, body: Type.Object({ in: Type.Boolean() }), response: { 200: Records, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsSeacan(me)) return reply.code(403).send(no)
      const item = await db.selectFrom('equipment').select(['id', 'name']).where('id', '=', req.params.id).where('section_id', 'in', mine(me)).executeTakeFirst()
      if (!item) return reply.code(404).send({ error: 'no such item' })
      if (!req.body.in && (await db.selectFrom('equipment_loan').select('id').where('equipment_id', '=', item.id).where('returned_at', 'is', null).executeTakeFirst())) return reply.code(409).send({ error: `Some of “${item.name}” is out. It can leave the seacan once it is back.` })
      await db.updateTable('equipment').set({ in_seacan: req.body.in }).where('id', '=', item.id).execute()
      await audit(db, me, req.body.in ? 'equipment put in the seacan' : 'equipment taken back from the seacan', { equipment: item.id, name: item.name })
      return all(me)
    })
    app.post('/api/seacan/:id/out', { schema: { params: Id, body: SeacanOutInput, response: { 200: Seacan, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsGear(me)) return reply.code(403).send(no)
      const result = await db.transaction().execute(async (tx) => {
        // One at a time for an item, so the last tent is not given twice.
        const item = await tx.selectFrom('equipment').select(['id', 'name', 'quantity']).where('id', '=', req.params.id).where('in_seacan', '=', true).forUpdate().executeTakeFirst()
        if (!item) return 404
        const { out } = await tx.selectFrom('equipment_loan').select((eb) => eb.fn.coalesce(eb.fn.sum<string>('quantity'), sql.lit('0')).as('out')).where('equipment_id', '=', item.id).where('returned_at', 'is', null).executeTakeFirstOrThrow()
        const left = item.quantity - Number(out)
        if (req.body.quantity > left) return left
        const { id } = await tx.insertInto('equipment_loan').values({ equipment_id: item.id, section_id: sectionOf(me), quantity: req.body.quantity, purpose: req.body.purpose.trim(), due_on: req.body.dueOn, taken_by: me.name }).returning('id').executeTakeFirstOrThrow()
        return { id, name: item.name }
      })
      if (result === 404) return reply.code(404).send({ error: 'no such item' })
      if (typeof result === 'number') return reply.code(409).send({ error: result > 0 ? `Only ${result} left in the seacan.` : 'None left in the seacan.' })
      await audit(db, me, 'seacan gear taken out', { loan: result.id, name: result.name, quantity: req.body.quantity, section: sectionOf(me) })
      return seacan(me)
    })
    app.post('/api/seacan/loans/:id/in', { schema: { params: Id, body: SeacanInInput, response: { 200: Seacan, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keepsGear(me)) return reply.code(403).send(no)
      const loan = (await seacan(me)).loans.find((l) => l.id === req.params.id)
      if (!loan) return reply.code(404).send({ error: 'no such loan' })
      if (!loan.mine) return reply.code(403).send(no)
      await db.updateTable('equipment_loan').set({ returned_at: new Date(), returned_by: me.name, return_note: req.body.note.trim() }).where('id', '=', loan.id).where('returned_at', 'is', null).execute()
      await audit(db, me, 'seacan gear brought back', { loan: loan.id, name: loan.name, quantity: loan.quantity, note: req.body.note.trim() })
      return seacan(me)
    })
  }
}
