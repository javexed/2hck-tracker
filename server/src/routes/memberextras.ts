// Leaders' notes on a member (for leaders who may see private details), a
// member's photo (leaders and the member's own family), and the year's roll-over.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { MemberNote, MemberNoteInput, PHOTO_MAX_BYTES, Problem, RollOverInput, type Me } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit, decidesForms, editsRoster, has, ownMemberIds, seesRoster } from '../rules.js'

export function memberExtraRoutes(db: Kysely<Database>, sealer: Sealer): FastifyPluginAsync {
  return async (fastify) => {
    fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: PHOTO_MAX_BYTES }, (_req, body, done) => done(null, body))
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }
    const notFound = { error: 'no such member' }
    const writesNotes = (me: Me) => seesRoster(me) && has(me, 'private')

    const notes = async (memberId: number) =>
      (await db.selectFrom('member_note').selectAll().where('member_id', '=', memberId).orderBy('at', 'desc').orderBy('id', 'desc').execute())
        .map((n) => ({ id: n.id, body: sealer.open<string>(n.body), by: n.by_name, at: n.at.toISOString() }))

    app.get('/api/members/:id/notes', { schema: { params: Id, response: { 200: Type.Array(MemberNote), 404: Problem } } }, async (req, reply) => {
      if (!writesNotes(req.me!)) return reply.code(404).send(notFound)
      return notes(req.params.id)
    })
    app.post('/api/members/:id/notes', { schema: { params: Id, body: MemberNoteInput, response: { 200: Type.Array(MemberNote), 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!writesNotes(me) || !(await db.selectFrom('member').select('id').where('id', '=', req.params.id).executeTakeFirst())) return reply.code(404).send(notFound)
      await db.insertInto('member_note').values({ member_id: req.params.id, body: sealer.seal(req.body.body.trim()), by_name: me.name, by_person: me.id }).execute()
      await audit(db, me, 'note added', { member: req.params.id })
      return notes(req.params.id)
    })
    app.delete('/api/members/:id/notes/:noteId', { schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }), noteId: Type.Integer({ minimum: 1 }) }), response: { 200: Type.Array(MemberNote), 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!writesNotes(me)) return reply.code(404).send(notFound)
      const gone = await db.deleteFrom('member_note').where('id', '=', req.params.noteId).where('member_id', '=', req.params.id).returning('id').executeTakeFirst()
      if (gone) await audit(db, me, 'note removed', { member: req.params.id })
      return notes(req.params.id)
    })

    // Photos. A parent is one of the family addresses of a youth, signed in as a parent.
    const family = async (me: Me, id: number) => (await ownMemberIds(db, me)).has(id)
    const changesPhoto = async (me: Me, id: number) => editsRoster(me) || ((me.role === 'parent' || decidesForms(me)) && (await family(me, id)))
    const kind = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png' : undefined)

    app.get('/api/members/:id/photo', { schema: { params: Id } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me) && !(await family(me, req.params.id))) return reply.code(404).send(notFound)
      const m = await db.selectFrom('member').select('photo').where('id', '=', req.params.id).executeTakeFirst()
      if (!m?.photo) return reply.code(404).send({ error: 'no photo' })
      const photo = Buffer.from(sealer.open<string>(m.photo), 'base64')
      return reply.header('content-type', kind(photo) ?? 'application/octet-stream').header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-cache').send(photo)
    })
    app.put('/api/members/:id/photo', { bodyLimit: PHOTO_MAX_BYTES, schema: { params: Id, response: { 204: Type.Null(), 400: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!(await changesPhoto(me, req.params.id))) return reply.code(404).send(notFound)
      const data = req.body
      if (!Buffer.isBuffer(data) || !kind(data)) return reply.code(400).send({ error: 'A JPEG or PNG picture, please.' })
      const row = await db.updateTable('member').set({ photo: sealer.seal(data.toString('base64')), updated_at: new Date() }).where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send(notFound)
      await audit(db, me, 'photo changed', { member: req.params.id })
      return reply.code(204).send(null)
    })
    app.delete('/api/members/:id/photo', { schema: { params: Id, response: { 204: Type.Null(), 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!(await changesPhoto(me, req.params.id))) return reply.code(404).send(notFound)
      await db.updateTable('member').set({ photo: null, updated_at: new Date() }).where('id', '=', req.params.id).execute()
      await audit(db, me, 'photo removed', { member: req.params.id })
      return reply.code(204).send(null)
    })

    // The year's roll-over: those who moved up or left, in one go. Their patrol place is freed.
    app.post('/api/rollover', { schema: { body: RollOverInput, response: { 200: Type.Object({ changed: Type.Integer() }), 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(no)
      let changed = 0
      await db.transaction().execute(async (tx) => {
        for (const c of req.body.changes) {
          const row = await tx.updateTable('member').set({ status: c.status, left_on: req.body.on, patrol_id: null, updated_at: new Date() })
            .where('id', '=', c.memberId).where('status', '=', 'active').returning('id').executeTakeFirst()
          if (row) changed++
        }
      })
      await audit(db, me, 'year rolled over', { changed, on: req.body.on })
      return { changed }
    })
  }
}
