// Parent consent forms. Needed for an event when its activity form says so.
// A family signs for its own youth (typed name as the signature); leaders
// who see the roster see who has signed; the medical notes and numbers on a
// signed form are for the family and leaders with "private", and every
// leader look at them is audited.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { CONSENT_STATEMENTS, ConsentInput, ConsentList, ConsentView, Problem, type ConsentDetails, type Me, type PrivateDetail } from 'shared'
import type { Sealer } from '../crypto.js'
import type { Database } from '../db.js'
import { audit, ownMemberIds, seesPrivate, seesRoster } from '../rules.js'

const KEYS = CONSENT_STATEMENTS.map(([k]) => k as string)

export function consentRoutes(db: Kysely<Database>, sealer: Sealer): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Params = Type.Object({ id: Type.Integer({ minimum: 1 }), memberId: Type.Integer({ minimum: 1 }) })
    const needed = async (eventId: number) =>
      !!(await db.selectFrom('activity_form').select('needs_consent').where('event_id', '=', eventId).executeTakeFirst())?.needs_consent
    const signedOf = (r: { signed_at: Date; signer_name: string } | undefined) => (r ? { at: r.signed_at.toISOString(), by: r.signer_name } : null)

    app.get('/api/events/:id/consent', { schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }) }), response: { 200: ConsentList, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const id = req.params.id
      if (!(await db.selectFrom('event').select('id').where('id', '=', id).executeTakeFirst())) return reply.code(404).send({ error: 'no such event' })
      const leader = seesRoster(me)
      let q = db.selectFrom('member')
        .leftJoin('event_signup', (j) => j.onRef('event_signup.member_id', '=', 'member.id').on('event_signup.event_id', '=', id))
        .leftJoin('event_attendance', (j) => j.onRef('event_attendance.member_id', '=', 'member.id').on('event_attendance.event_id', '=', id))
        .leftJoin('consent_form', (j) => j.onRef('consent_form.member_id', '=', 'member.id').on('consent_form.event_id', '=', id))
        .select(['member.id', 'member.first_name', 'member.last_name', 'event_signup.answer', 'event_attendance.member_id as came', 'consent_form.signed_at', 'consent_form.signer_name'])
        .where('member.kind', '=', 'youth').orderBy('member.last_name').orderBy('member.first_name')
      if (leader) q = q.where((eb) => eb.or([eb('event_signup.answer', '=', 'yes'), eb('event_attendance.member_id', 'is not', null), eb('consent_form.member_id', 'is not', null)]))
      else {
        const own = [...(await ownMemberIds(db, me))]
        if (!own.length) return { needed: await needed(id), people: [] }
        q = q.where('member.id', 'in', own).where('member.status', '=', 'active')
      }
      const rows = await q.execute()
      return {
        needed: await needed(id),
        people: rows.map((r) => ({
          memberId: r.id, firstName: r.first_name, lastName: r.last_name, going: r.answer === 'yes' || r.came !== null,
          signed: r.signed_at && r.signer_name !== null ? { at: r.signed_at.toISOString(), by: r.signer_name } : null,
        })),
      }
    })

    app.get('/api/events/:id/consent/:memberId', { schema: { params: Params, response: { 200: ConsentView, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const { id, memberId } = req.params
      const family = (await ownMemberIds(db, me)).has(memberId)
      if (!family && !(await seesPrivate(db, me, memberId))) return reply.code(404).send({ error: 'not found' })
      const m = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'private_details']).where('id', '=', memberId).executeTakeFirst()
      if (!m || !(await db.selectFrom('event').select('id').where('id', '=', id).executeTakeFirst())) return reply.code(404).send({ error: 'not found' })
      const form = await db.selectFrom('consent_form').selectAll().where('event_id', '=', id).where('member_id', '=', memberId).executeTakeFirst()
      if (!family && !form) return reply.code(404).send({ error: 'not signed' })
      if (!family) await audit(db, me, 'consent form viewed', { event: id, member: memberId })
      let details: ConsentDetails
      if (form) details = sealer.open<ConsentDetails>(form.details)
      else {
        // Start from what the family already gave the troop.
        const priv = m.private_details ? sealer.open<PrivateDetail[]>(m.private_details) : []
        const of = (...kinds: string[]) => priv.filter((d) => kinds.includes(d.kind))
        details = {
          medical: of('healthnotes', 'allergies', 'diet').map((d) => (d.label ? `${d.label}: ${d.value}` : d.value)).join('\n'),
          emergencyName: '', emergencyPhone: '',
          youthPhone: of('phone').find((d) => /mobile|cell|youth/i.test(d.label))?.value ?? '',
          address: of('address')[0]?.value ?? '',
        }
      }
      return {
        member: { id: m.id, firstName: m.first_name, lastName: m.last_name },
        signed: signedOf(form), agreed: form?.agreed ?? [], details,
        may: { sign: family && me.role !== 'youth' && (await needed(id)) },
      }
    })

    app.put('/api/events/:id/consent/:memberId', { schema: { params: Params, body: ConsentInput, response: { 204: Type.Null(), 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      const { id, memberId } = req.params
      if (!(await ownMemberIds(db, me)).has(memberId)) return reply.code(404).send({ error: 'not found' })
      // A youth sees their own form but cannot sign it: that is for a parent or guardian.
      if (me.role === 'youth') return reply.code(403).send({ error: 'A parent or guardian signs this.' })
      if (!(await needed(id))) return reply.code(409).send({ error: 'no consent form needed' })
      const b = req.body
      if (KEYS.some((k) => !b.agreed.includes(k))) return reply.code(400).send({ error: 'Tick each statement to sign.' })
      if (!b.signerName.trim()) return reply.code(400).send({ error: 'Type your name to sign.' })
      const values = {
        agreed: KEYS, signer_name: b.signerName.trim(), signer_email: me.email, signed_by_person: me.id, signed_at: new Date(), source: 'tracker' as const,
        details: sealer.seal({ medical: b.medical.trim(), emergencyName: b.emergencyName.trim(), emergencyPhone: b.emergencyPhone.trim(), youthPhone: b.youthPhone.trim(), address: b.address.trim() } satisfies ConsentDetails),
      }
      await db.insertInto('consent_form').values({ event_id: id, member_id: memberId, ...values })
        .onConflict((oc) => oc.columns(['event_id', 'member_id']).doUpdateSet(values)).execute()
      await audit(db, me, 'consent form signed', { event: id, member: memberId })
      return reply.code(204).send(null)
    })
  }
}
