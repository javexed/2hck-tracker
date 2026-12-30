// The waiting list of the section in view: children who have asked for a place. Scouters who see the
// roster, the commissioner and the committee read it; those who manage the roster change it and turn an
// entry into a member. How to reach the family is sealed, and shown only to those who see private details.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { Problem, Waitlist, WaitlistInput, type Me } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit, decidesForms, editsRoster, has, sectionOf, seesRoster, syncStay } from '../rules.js'

interface Contact { name: string; email: string; phone: string }

export function waitlistRoutes(db: Kysely<Database>, sealer: Sealer): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }
    const reads = (me: Me) => seesRoster(me) || decidesForms(me)
    const seesContact = (me: Me) => editsRoster(me) && has(me, 'private')

    async function all(me: Me) {
      const rows = await db.selectFrom('waitlist').selectAll().where('section_id', '=', sectionOf(me)).orderBy('asked_on').orderBy('id').execute()
      return {
        entries: rows.map((r) => ({
          id: r.id, firstName: r.first_name, lastName: r.last_name, birthdate: r.birthdate, askedOn: r.asked_on,
          contact: seesContact(me) ? (r.contact ? sealer.open<Contact>(r.contact) : { name: '', email: '', phone: '' }) : null,
          notes: r.notes, status: r.status, memberId: r.member_id,
        })),
        may: { change: editsRoster(me) },
      }
    }
    const values = (b: WaitlistInput, me: Me) => ({
      first_name: b.firstName.trim(), last_name: b.lastName.trim(), birthdate: b.birthdate, asked_on: b.askedOn, notes: b.notes.trim(), status: b.status, updated_at: new Date(),
      ...(b.contact && seesContact(me) ? { contact: sealer.seal({ name: b.contact.name.trim(), email: b.contact.email.trim().toLowerCase(), phone: b.contact.phone.trim() }) } : {}),
    })

    app.get('/api/waitlist', { schema: { response: { 200: Waitlist, 403: Problem } } }, async (req, reply) => (reads(req.me!) ? all(req.me!) : reply.code(403).send(no)))

    app.post('/api/waitlist', { schema: { body: WaitlistInput, response: { 201: Waitlist, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(no)
      const row = await db.insertInto('waitlist').values({ section_id: sectionOf(me), ...values(req.body, me) }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, 'waiting list: added', { entry: row.id })
      return reply.code(201).send(await all(me))
    })

    app.put('/api/waitlist/:id', { schema: { params: Id, body: WaitlistInput, response: { 200: Waitlist, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(no)
      const row = await db.updateTable('waitlist').set(values(req.body, me)).where('id', '=', req.params.id).where('section_id', '=', sectionOf(me)).where('status', '<>', 'joined').returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such entry' })
      await audit(db, me, 'waiting list: changed', { entry: row.id, status: req.body.status })
      return all(me)
    })

    app.delete('/api/waitlist/:id', { schema: { params: Id, response: { 200: Waitlist, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(no)
      const row = await db.deleteFrom('waitlist').where('id', '=', req.params.id).where('section_id', '=', sectionOf(me)).returning('id').executeTakeFirst()
      if (!row) return reply.code(404).send({ error: 'no such entry' })
      await audit(db, me, 'waiting list: removed', { entry: row.id })
      return all(me)
    })

    // They have a place: the entry becomes a member of the section, and the family's address (when there is one) is tied to the youth.
    app.post('/api/waitlist/:id/join', { schema: { params: Id, response: { 200: Type.Object({ memberId: Type.Integer() }), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(no)
      const memberId = await db.transaction().execute(async (tx) => {
        const w = await tx.selectFrom('waitlist').selectAll().where('id', '=', req.params.id).where('section_id', '=', sectionOf(me)).where('status', '<>', 'joined').forUpdate().executeTakeFirst()
        if (!w) return null
        const m = await tx.insertInto('member').values({ first_name: w.first_name, last_name: w.last_name, kind: 'youth', role: 'scout', status: 'active', birthdate: w.birthdate, joined_on: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }), section_id: w.section_id }).returning('id').executeTakeFirstOrThrow()
        const contact = w.contact ? sealer.open<Contact>(w.contact) : null
        if (contact?.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact.email)) await tx.insertInto('member_viewer').values({ member_id: m.id, email: contact.email }).onConflict((oc) => oc.doNothing()).execute()
        if (contact?.phone) await tx.updateTable('member').set({ private_details: sealer.seal([{ kind: 'phone', label: contact.name || 'Family', value: contact.phone }]) }).where('id', '=', m.id).execute()
        await tx.updateTable('waitlist').set({ status: 'joined', member_id: m.id, updated_at: new Date() }).where('id', '=', w.id).execute()
        return m.id
      })
      if (!memberId) return reply.code(404).send({ error: 'no such entry' })
      await syncStay(db, memberId)
      await audit(db, me, 'waiting list: joined', { entry: req.params.id, member: memberId })
      return { memberId }
    })
  }
}
