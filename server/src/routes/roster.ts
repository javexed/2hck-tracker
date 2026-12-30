import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { FamilyDetailsInput, MemberDetail, MemberInput, MemberSummary, Patrol, PatrolBoard, PatrolInput, Problem, type Me, type MemberInput as Input, type PrivateDetail } from 'shared'
import type { Kysely, Selectable } from 'kysely'
import type { Database, MemberTable } from '../db.js'
import type { Sealer } from '../crypto.js'
import { signInsFollow } from './people.js'
import { arranges, audit, editsRoster, has, inSection, ownMemberIds, sectionOf, seesPrivate, seesRoster, syncStay } from '../rules.js'

const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
const forbidden = { error: 'not allowed' }

const summary = (m: Selectable<MemberTable>) => ({
  id: m.id,
  firstName: m.first_name,
  lastName: m.last_name,
  kind: m.kind,
  role: m.role,
  patrolId: m.patrol_id,
  status: m.status,
})

function columns(input: Input) {
  return {
    first_name: input.firstName.trim(),
    last_name: input.lastName.trim(),
    kind: input.kind,
    role: input.role,
    patrol_id: input.patrolId,
    status: input.status,
    birthdate: input.birthdate,
    joined_on: input.joinedOn,
    left_on: input.leftOn,
    ...(input.uniformSize !== undefined ? { uniform_size: input.uniformSize.trim() } : {}),
    scouting_since: input.scoutingSince,
    membership_number: input.membershipNumber?.trim() || null,
    photo_consent: input.photoConsent,
  }
}

export function rosterRoutes(db: Kysely<Database>, sealer: Sealer): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()

    async function detail(id: number, showPrivate: boolean) {
      const m = await db.selectFrom('member').selectAll().where('id', '=', id).executeTakeFirst()
      if (!m) return null
      const emails = await db.selectFrom('member_email').select(['email', 'private']).where('member_id', '=', id).orderBy('email').execute()
      return {
        ...summary(m),
        birthdate: m.birthdate,
        joinedOn: m.joined_on,
        leftOn: m.left_on,
        scoutingSince: m.scouting_since,
        membershipNumber: m.membership_number,
        registration: m.registration_seen_on ? { status: m.registration_status ?? '', year: m.registration_year ?? '', renewedNextYear: m.renewed_next_year, seenOn: m.registration_seen_on } : null,
        photoConsent: m.photo_consent,
        uniformSize: m.uniform_size,
        emails: showPrivate ? emails : emails.filter((e) => !e.private),
        privateDetails: showPrivate ? (m.private_details ? sealer.open<PrivateDetail[]>(m.private_details) : []) : null,
      }
    }

    async function mayView(me: Me, id: number) {
      return seesRoster(me) || (await ownMemberIds(db, me)).has(id)
    }

    app.get('/api/patrols', { schema: { response: { 200: Type.Array(Patrol) } } }, async (req) =>
      db.selectFrom('patrol').select(['id', 'name']).where('section_id', '=', sectionOf(req.me!)).orderBy('name').execute(),
    )

    // The board: names and patrols only, for Scouters who see the roster and for those who arrange patrols.
    app.get('/api/patrols/board', { schema: { response: { 200: PatrolBoard, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      const may = await arranges(db, me)
      if (!may && !seesRoster(me)) return reply.code(403).send(forbidden)
      const section = sectionOf(me)
      const members = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind', 'patrol_id']).where('status', '=', 'active')
        .where('kind', 'in', may === 'youth' ? ['youth'] : ['youth', 'leader']).where(inSection(db, section)).orderBy('first_name').orderBy('last_name').execute()
      return {
        patrols: await db.selectFrom('patrol').select(['id', 'name']).where('section_id', '=', section).orderBy('name').execute(),
        members: members.map((m) => ({ id: m.id, firstName: m.first_name, lastName: m.last_name, kind: m.kind, patrolId: m.patrol_id })),
        may: { edit: !!may, leaders: may !== 'youth' },
      }
    })

    app.post('/api/patrols', { schema: { body: PatrolInput, response: { 201: Patrol, 403: Problem, 409: Problem } } }, async (req, reply) => {
      const may = await arranges(db, req.me!)
      if (!may) return reply.code(403).send(forbidden)
      const name = req.body.name.trim()
      if (await db.selectFrom('patrol').select('id').where('section_id', '=', sectionOf(req.me!)).where('name', '=', name).executeTakeFirst()) return reply.code(409).send({ error: 'a patrol has that name' })
      const patrol = await db.insertInto('patrol').values({ name, section_id: sectionOf(req.me!) }).returning(['id', 'name']).executeTakeFirstOrThrow()
      await audit(db, req.me!, 'patrol added', { id: patrol.id, name })
      return reply.code(201).send(patrol)
    })

    app.put('/api/patrols/:id', { schema: { params: Id, body: PatrolInput, response: { 200: Patrol, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const may = await arranges(db, req.me!)
      if (!may) return reply.code(403).send(forbidden)
      const patrol = await db.updateTable('patrol').set({ name: req.body.name.trim() }).where('id', '=', req.params.id).where('section_id', '=', sectionOf(req.me!)).returning(['id', 'name']).executeTakeFirst()
      if (!patrol) return reply.code(404).send({ error: 'no such patrol' })
      await audit(db, req.me!, 'patrol renamed', { id: patrol.id, name: patrol.name })
      return patrol
    })

    app.delete('/api/patrols/:id', { schema: { params: Id, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const may = await arranges(db, req.me!)
      if (!may) return reply.code(403).send(forbidden)
      const gone = await db.deleteFrom('patrol').where('id', '=', req.params.id).where('section_id', '=', sectionOf(req.me!)).returning('name').executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such patrol' })
      await audit(db, req.me!, 'patrol removed', { id: req.params.id, name: gone.name })
      return reply.code(204).send(null)
    })

    // Moving one member between patrols, without the whole member form.
    const PatrolMember = Type.Object({ id: Type.Integer(), memberId: Type.Integer() })
    app.put('/api/patrols/:id/members/:memberId', { schema: { params: PatrolMember, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const may = await arranges(db, req.me!)
      if (!may) return reply.code(403).send(forbidden)
      // The patrol and the member are both of the section in view.
      if (!(await db.selectFrom('patrol').select('id').where('id', '=', req.params.id).where('section_id', '=', sectionOf(req.me!)).executeTakeFirst())) return reply.code(404).send({ error: 'no such patrol' })
      const moved = await db.updateTable('member').set({ patrol_id: req.params.id }).where('id', '=', req.params.memberId).where(inSection(db, sectionOf(req.me!))).$if(may === 'youth', (q) => q.where('kind', '=', 'youth')).returning('id').executeTakeFirst()
      if (!moved) return reply.code(404).send({ error: 'no such member' })
      await audit(db, req.me!, 'patrol changed', { member: req.params.memberId, patrol: req.params.id })
      return reply.code(204).send(null)
    })
    app.delete('/api/members/:id/patrol', { schema: { params: Id, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const may = await arranges(db, req.me!)
      if (!may) return reply.code(403).send(forbidden)
      const moved = await db.updateTable('member').set({ patrol_id: null }).where('id', '=', req.params.id).where(inSection(db, sectionOf(req.me!))).$if(may === 'youth', (q) => q.where('kind', '=', 'youth')).returning('id').executeTakeFirst()
      if (!moved) return reply.code(404).send({ error: 'no such member' })
      await audit(db, req.me!, 'patrol changed', { member: req.params.id, patrol: null })
      return reply.code(204).send(null)
    })

    // The roster: everyone for those who see it, otherwise one's own family.
    app.get('/api/members', { schema: { response: { 200: Type.Array(MemberSummary) } } }, async (req) => {
      const me = req.me!
      let query = db.selectFrom('member').selectAll().orderBy('last_name').orderBy('first_name')
      if (seesRoster(me)) query = query.where(inSection(db, sectionOf(me)))
      else {
        const ids = [...(await ownMemberIds(db, me))]
        if (!ids.length) return []
        query = query.where('id', 'in', ids)
      }
      return (await query.execute()).map(summary)
    })

    /** The sections a member is in now: where their record sits, and each other current stay. */
    async function stays(id: number) {
      const m = await db.selectFrom('member').select('section_id').where('id', '=', id).executeTakeFirst()
      if (!m) return []
      const active = new Set((await db.selectFrom('member_section').select('section_id').where('member_id', '=', id).where('status', '=', 'active').execute()).map((s) => s.section_id))
      return (await db.selectFrom('section').select(['id', 'name']).orderBy('position').execute())
        .filter((s) => s.id === m.section_id || active.has(s.id)).map((s) => ({ sectionId: s.id, name: s.name, home: s.id === m.section_id }))
    }
    const Stays = Type.Array(Type.Object({ sectionId: Type.Integer(), name: Type.String(), home: Type.Boolean() }))
    const InSection = Type.Object({ id: Type.Integer({ minimum: 1 }), sectionId: Type.Integer({ minimum: 1 }) })

    // A Scouter who also helps in another section: added there, or taken off again. Where their record sits is not changed here.
    app.put('/api/members/:id/sections/:sectionId', { schema: { params: InSection, response: { 200: Stays, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(forbidden)
      const { id, sectionId } = req.params
      const m = await db.selectFrom('member').select(['role', 'section_id']).where('id', '=', id).executeTakeFirst()
      if (!m || !(await db.selectFrom('section').select('id').where('id', '=', sectionId).executeTakeFirst())) return reply.code(404).send({ error: 'no such member' })
      const there = await db.selectFrom('member_section').select(['id', 'status']).where('member_id', '=', id).where('section_id', '=', sectionId).orderBy('id', 'desc').execute()
      if (sectionId !== m.section_id && !there.some((s) => s.status === 'active')) {
        const today = new Date().toISOString().slice(0, 10)
        if (there[0]) await db.updateTable('member_section').set({ status: 'active', left_on: null }).where('id', '=', there[0].id).execute()
        else await db.insertInto('member_section').values({ member_id: id, section_id: sectionId, st_id: null, role: m.role, status: 'active', patrol_id: null, joined_on: today, left_on: null }).execute()
        await audit(db, me, 'member added to a section', { member: id, section: sectionId })
      }
      return stays(id)
    })
    app.delete('/api/members/:id/sections/:sectionId', { schema: { params: InSection, response: { 200: Stays, 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(forbidden)
      const { id, sectionId } = req.params
      const m = await db.selectFrom('member').select('section_id').where('id', '=', id).executeTakeFirst()
      if (!m) return reply.code(404).send({ error: 'no such member' })
      if (sectionId === m.section_id) return reply.code(400).send({ error: 'Their record is in this section: change their status instead.' })
      const ended = await db.updateTable('member_section').set({ status: 'withdrawn', left_on: new Date().toISOString().slice(0, 10) })
        .where('member_id', '=', id).where('section_id', '=', sectionId).where('status', '=', 'active').returning('id').execute()
      if (ended.length) await audit(db, me, 'member taken off a section', { member: id, section: sectionId })
      return stays(id)
    })

    app.get('/api/members/:id', { schema: { params: Id, response: { 200: MemberDetail, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      // Not allowed looks the same as not there: no hint who is on the roster.
      if (!(await mayView(me, req.params.id))) return reply.code(404).send({ error: 'no such member' })
      const showPrivate = await seesPrivate(db, me, req.params.id)
      const member = await detail(req.params.id, showPrivate)
      if (!member) return reply.code(404).send({ error: 'no such member' })
      if (showPrivate) await audit(db, me, 'private details viewed', { member: req.params.id })
      const parent = await isParentOf(me, req.params.id)
      const photo = await db.selectFrom('member').select((eb) => eb('photo', 'is not', null).as('has')).where('id', '=', req.params.id).executeTakeFirst()
      return { ...member, familyEdit: parent, hasPhoto: !!photo?.has, photoEdit: parent || editsRoster(me), seesNotes: seesRoster(me) && has(me, 'private'), ...(editsRoster(me) ? { stays: await stays(req.params.id) } : {}) }
    })

    /** A parent (never the youth themself) of this youth, by the family addresses. */
    async function isParentOf(me: Me, memberId: number) {
      if (me.role === 'youth') return false
      return !!(await db.selectFrom('member_viewer').innerJoin('member', 'member.id', 'member_viewer.member_id').select('member.id')
        .where('member_viewer.email', '=', me.email).where('member.id', '=', memberId).where('member.kind', '=', 'youth').executeTakeFirst())
    }

    // A parent keeps their own youth's contact and health details up to date.
    app.put('/api/members/:id/family-details', { schema: { params: Id, body: FamilyDetailsInput, response: { 200: MemberDetail, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const id = req.params.id
      if (!(await isParentOf(me, id))) return reply.code(404).send({ error: 'no such member' })
      const privateDetails = req.body.privateDetails.filter((d) => d.value.trim())
      await db.updateTable('member').set({ photo_consent: req.body.photoConsent, ...(req.body.uniformSize !== undefined ? { uniform_size: req.body.uniformSize.trim() } : {}), private_details: sealer.seal(privateDetails), updated_at: new Date() }).where('id', '=', id).execute()
      await audit(db, me, 'member changed by family', { member: id })
      return { ...(await detail(id, true))!, familyEdit: true }
    })

    app.post('/api/members', { schema: { body: MemberInput, response: { 201: MemberDetail, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(forbidden)
      const id = await db.transaction().execute(async (tx) => {
        const row = await tx
          .insertInto('member')
          .values({ ...columns(req.body), section_id: sectionOf(me), private_details: req.body.privateDetails && me.permissions.includes('private') ? sealer.seal(req.body.privateDetails) : null })
          .returning('id')
          .executeTakeFirstOrThrow()
        if (req.body.emails.length) await tx.insertInto('member_email').values(req.body.emails.map((e) => ({ member_id: row.id, email: e.email.toLowerCase(), private: e.private }))).execute()
        return row.id
      })
      await syncStay(db, id)
      await audit(db, me, 'member added', { member: id })
      return reply.code(201).send((await detail(id, await seesPrivate(db, me, id)))!)
    })

    app.put('/api/members/:id', { schema: { params: Id, body: MemberInput, response: { 200: MemberDetail, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!editsRoster(me)) return reply.code(403).send(forbidden)
      const id = req.params.id
      const changesPrivate = req.body.privateDetails !== undefined
      if (changesPrivate && !(await seesPrivate(db, me, id))) return reply.code(403).send({ error: 'not allowed to change private details' })
      const found = await db.transaction().execute(async (tx) => {
        const set = { ...columns(req.body), updated_at: new Date(), ...(changesPrivate ? { private_details: sealer.seal(req.body.privateDetails) } : {}) }
        const row = await tx.updateTable('member').set(set).where('id', '=', id).returning('id').executeTakeFirst()
        if (!row) return false
        // Private addresses are only replaced by someone who can see them.
        const keepPrivate = !(await seesPrivate(db, me, id))
        let del = tx.deleteFrom('member_email').where('member_id', '=', id)
        if (keepPrivate) del = del.where('private', '=', false)
        await del.execute()
        const emails = req.body.emails.filter((e) => !(keepPrivate && e.private))
        if (emails.length) await tx.insertInto('member_email').values(emails.map((e) => ({ member_id: id, email: e.email.toLowerCase(), private: e.private }))).onConflict((oc) => oc.doNothing()).execute()
        return true
      })
      if (!found) return reply.code(404).send({ error: 'no such member' })
      await syncStay(db, id)
      const signInsOff = await signInsFollow(db, id, me.id)
      await audit(db, me, 'member changed', { member: id, privateDetails: changesPrivate, ...(signInsOff ? { signInsOff } : {}) })
      return (await detail(id, await seesPrivate(db, me, id)))!
    })
  }
}
