// Qualifications leaders and helpers hold, with when each runs out. Leaders who
// see the roster, and the commissioner, may look; leaders who see the roster record them.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { HeldInput, Problem, Qualifications, QualificationTypeInput, type Me } from 'shared'
import type { Database } from '../db.js'
import { audit, decidesForms, inSection, sectionOf, seesRoster } from '../rules.js'

export function qualificationRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const Held = Type.Object({ id: Type.Integer({ minimum: 1 }), qualificationId: Type.Integer({ minimum: 1 }) })
    const looks = (me: Me) => seesRoster(me) || decidesForms(me)

    async function all(me: Me): Promise<Qualifications> {
      const types = await db.selectFrom('qualification').selectAll().orderBy('category').orderBy('name').execute()
      const held = await db.selectFrom('member_qualification').select(['member_id', 'qualification_id', 'expires_on', 'notes']).execute()
      const holders = [...new Set(held.map((h) => h.member_id))]
      // Every active Scouter, and anyone else with something recorded.
      const people = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind', 'status'])
        .where(inSection(db, sectionOf(me)))
        .where((eb) => eb.or([eb.and([eb('kind', '=', 'leader'), eb('status', '=', 'active')]), ...(holders.length ? [eb('id', 'in', holders)] : [])]))
        .orderBy('last_name').orderBy('first_name').execute()
      return {
        types: types.map((t) => ({ id: t.id, name: t.name, short: t.short, category: t.category, termYears: t.term_years, required: t.required, retired: t.retired })),
        people: people.map((p) => ({
          memberId: p.id, name: `${p.first_name} ${p.last_name}`.trim(), kind: p.kind, active: p.status === 'active',
          held: held.filter((h) => h.member_id === p.id).map((h) => ({ qualificationId: h.qualification_id, expiresOn: h.expires_on, notes: h.notes })),
        })),
        may: { change: seesRoster(me) },
      }
    }

    app.get('/api/qualifications', { schema: { response: { 200: Qualifications, 403: Problem } } }, async (req, reply) => {
      if (!looks(req.me!)) return reply.code(403).send(no)
      return all(req.me!)
    })

    const columns = (b: QualificationTypeInput) => ({ name: b.name.trim(), short: b.short.trim(), category: b.category.trim(), term_years: b.termYears, required: b.required, retired: b.retired })
    app.post('/api/qualifications', { schema: { body: QualificationTypeInput, response: { 200: Qualifications, 403: Problem } } }, async (req, reply) => {
      if (!seesRoster(req.me!)) return reply.code(403).send(no)
      const { id } = await db.insertInto('qualification').values(columns(req.body)).returning('id').executeTakeFirstOrThrow()
      await audit(db, req.me!, 'qualification type added', { qualification: id })
      return all(req.me!)
    })
    app.put('/api/qualifications/:id', { schema: { params: Id, body: QualificationTypeInput, response: { 200: Qualifications, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!seesRoster(req.me!)) return reply.code(403).send(no)
      const row = await db.updateTable('qualification').set(columns(req.body)).where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such qualification' })
      await audit(db, req.me!, 'qualification type changed', { qualification: row.id })
      return all(req.me!)
    })

    app.put('/api/members/:id/qualifications/:qualificationId', { schema: { params: Held, body: HeldInput, response: { 200: Qualifications, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      const { id, qualificationId } = req.params
      const type = await db.selectFrom('qualification').select('term_years').where('id', '=', qualificationId).executeTakeFirst()
      if (!type || !(await db.selectFrom('member').select('id').where('id', '=', id).executeTakeFirst())) return reply.code(404).send({ error: 'no such member or qualification' })
      // One that does not run out keeps no date.
      const set = { expires_on: type.term_years > 0 ? req.body.expiresOn : null, notes: req.body.notes.trim(), updated_by: me.name, updated_at: new Date() }
      await db.insertInto('member_qualification').values({ member_id: id, qualification_id: qualificationId, ...set })
        .onConflict((oc) => oc.columns(['member_id', 'qualification_id']).doUpdateSet(set)).execute()
      await audit(db, me, 'qualification recorded', { member: id, qualification: qualificationId })
      return all(me)
    })
    app.delete('/api/members/:id/qualifications/:qualificationId', { schema: { params: Held, response: { 200: Qualifications, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!seesRoster(me)) return reply.code(403).send(no)
      const gone = await db.deleteFrom('member_qualification').where('member_id', '=', req.params.id).where('qualification_id', '=', req.params.qualificationId).returning('member_id').executeTakeFirst()
      if (gone) await audit(db, me, 'qualification removed', { member: req.params.id, qualification: req.params.qualificationId })
      return all(me)
    })
  }
}
