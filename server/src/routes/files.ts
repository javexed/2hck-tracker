// Files attached to events. Anyone signed in may fetch a file meant for
// everyone; one marked for leaders needs the roster. Leaders who schedule add and remove.
import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { EventFileInput, EventFiles, FILE_MAX_BYTES, FileAudience, Problem } from 'shared'
import type { Database } from '../db.js'
import { audit, schedules, seesRoster } from '../rules.js'

const ZIP = [0x50, 0x4b, 0x03, 0x04], OLE = [0xd0, 0xcf, 0x11, 0xe0]
const starts = (b: Buffer, sig: number[]) => sig.every((x, i) => b[i] === x)
/** What a file is, from its first bytes and its name. Undefined: not a kind we keep. */
export function fileType(data: Buffer, name: string): string | undefined {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ''
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf'
  if (starts(data, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (starts(data, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (starts(data, ZIP) && ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  if (starts(data, ZIP) && ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (starts(data, OLE) && ext === 'doc') return 'application/msword'
  if (starts(data, OLE) && ext === 'xls') return 'application/vnd.ms-excel'
  return undefined
}

/** Keeps the bytes once however many events they hang on, and links them to the event. */
export async function attach(db: Kysely<Database>, eventId: number, data: Buffer, type: string, link: { name: string; audience: 'everyone' | 'leaders'; added_by: string; source?: 'tracker' | 'scoutstracker' }) {
  const sha256 = createHash('sha256').update(data).digest('hex')
  const file = (await db.selectFrom('file').select('id').where('sha256', '=', sha256).executeTakeFirst())
    ?? (await db.insertInto('file').values({ sha256, type, bytes: data.length, data }).returning('id').executeTakeFirstOrThrow())
  const added = await db.insertInto('event_file').values({ event_id: eventId, file_id: file.id, ...link }).onConflict((oc) => oc.doNothing()).returning('file_id').executeTakeFirst()
  return { fileId: file.id, added: !!added }
}

export function fileRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    // Uploads arrive as the file's own bytes.
    fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: FILE_MAX_BYTES }, (_req, body, done) => done(null, body))
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const Ids = Type.Object({ id: Type.Integer({ minimum: 1 }), fileId: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }

    const list = async (eventId: number, leader: boolean) => {
      let q = db.selectFrom('event_file').innerJoin('file', 'file.id', 'event_file.file_id')
        .select(['file.id', 'event_file.name', 'file.type', 'file.bytes', 'event_file.audience']).where('event_file.event_id', '=', eventId).orderBy('event_file.name')
      if (!leader) q = q.where('event_file.audience', '=', 'everyone')
      return (await q.execute()).map((f) => ({ fileId: f.id, name: f.name, type: f.type, bytes: f.bytes, audience: f.audience }))
    }

    app.get('/api/events/:id/files', { schema: { params: Id, response: { 200: EventFiles } } }, async (req) => ({
      files: await list(req.params.id, seesRoster(req.me!)), may: { change: schedules(req.me!) },
    }))

    app.get('/api/events/:id/files/:fileId', { schema: { params: Ids } }, async (req, reply) => {
      const f = await db.selectFrom('event_file').innerJoin('file', 'file.id', 'event_file.file_id')
        .select(['event_file.name', 'event_file.audience', 'file.type', 'file.data'])
        .where('event_file.event_id', '=', req.params.id).where('event_file.file_id', '=', req.params.fileId).executeTakeFirst()
      if (!f || (f.audience === 'leaders' && !seesRoster(req.me!))) return reply.code(404).send({ error: 'no such file' })
      // Always a download, never shown in the tracker's own page: a file is not trusted to be what it says.
      return reply.header('content-type', f.type).header('x-content-type-options', 'nosniff')
        .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`).header('cache-control', 'private, no-store').send(f.data)
    })

    app.post('/api/events/:id/files', {
      bodyLimit: FILE_MAX_BYTES,
      schema: { params: Id, querystring: Type.Object({ name: Type.String({ minLength: 1, maxLength: 150 }), audience: Type.Optional(FileAudience) }), response: { 201: EventFiles, 400: Problem, 403: Problem, 404: Problem } },
    }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send(no)
      if (!(await db.selectFrom('event').select('id').where('id', '=', req.params.id).executeTakeFirst())) return reply.code(404).send({ error: 'no such event' })
      const data = req.body
      if (!Buffer.isBuffer(data) || !data.length) return reply.code(400).send({ error: 'no file' })
      const name = req.query.name.replace(/[\\/\u0000-\u001f]/g, ' ').trim()
      const type = fileType(data, name)
      if (!type) return reply.code(400).send({ error: 'PDF, Word, Excel, PNG or JPEG files only' })
      const { fileId } = await attach(db, req.params.id, data, type, { name, audience: req.query.audience ?? 'everyone', added_by: me.name })
      await audit(db, me, 'file attached', { event: req.params.id, file: fileId, bytes: data.length })
      return reply.code(201).send({ files: await list(req.params.id, true), may: { change: true } })
    })

    app.put('/api/events/:id/files/:fileId', { schema: { params: Ids, body: EventFileInput, response: { 200: EventFiles, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send(no)
      const row = await db.updateTable('event_file').set({ name: req.body.name.trim(), audience: req.body.audience })
        .where('event_id', '=', req.params.id).where('file_id', '=', req.params.fileId).returning('file_id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such file' })
      return { files: await list(req.params.id, true), may: { change: true } }
    })

    app.delete('/api/events/:id/files/:fileId', { schema: { params: Ids, response: { 200: EventFiles, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!schedules(me)) return reply.code(403).send(no)
      const gone = await db.deleteFrom('event_file').where('event_id', '=', req.params.id).where('file_id', '=', req.params.fileId).returning('file_id').executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such file' })
      // The bytes go when no event holds them any more.
      await db.deleteFrom('file').where('id', '=', gone.file_id).where((eb) => eb.not(eb.exists(eb.selectFrom('event_file').select('file_id').where('file_id', '=', gone.file_id)))).execute()
      await audit(db, me, 'file removed', { event: req.params.id, file: gone.file_id })
      return { files: await list(req.params.id, true), may: { change: true } }
    })
  }
}
