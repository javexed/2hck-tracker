// Who can sign in, and what each may do: for people with "administer".
// Being listed here is half of it: the address must also be let through by
// Cloudflare Access, which is changed outside the tracker.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { withBasic, approves, staff, FamilyAccessInput, MemberAccess, OwnAccessInput, PERMISSIONS, PersonInput, PersonRow, Problem, type Permission, type Role } from 'shared'
import type { Database } from '../db.js'
import { audit, has } from '../rules.js'

/**
 * Sign-ins follow the roster: when a member is no longer active, their own sign-in is switched off,
 * and so is a parent's who then has no active youth left. Never the person doing it. Returns how many.
 */
export async function signInsFollow(db: Kysely<Database>, memberId: number, by: number): Promise<number> {
  const m = await db.selectFrom('member').select(['status']).where('id', '=', memberId).executeTakeFirst()
  if (!m || m.status === 'active') return 0
  const own = await db.updateTable('person').set({ active: false }).where('member_id', '=', memberId).where('active', '=', true).where('id', '!=', by).returning('id').execute()
  const stillActive = db.selectFrom('member_viewer').innerJoin('member', 'member.id', 'member_viewer.member_id').select('member_viewer.email').where('member.status', '=', 'active')
  const parents = await db.updateTable('person').set({ active: false }).where('role', '=', 'parent').where('active', '=', true).where('id', '!=', by)
    .where('email', 'in', db.selectFrom('member_viewer').select('email').where('member_id', '=', memberId)).where('email', 'not in', stillActive).returning('id').execute()
  return own.length + parents.length
}

export function peopleRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }
    const STAND_IN = '%@test.invalid'

    async function list(ids?: number[]) {
      let q = db.selectFrom('person').leftJoin('member', 'member.id', 'person.member_id')
        .select(['person.id', 'person.email', 'person.name', 'person.role', 'person.active', 'person.member_id', 'member.first_name', 'member.last_name'])
        .where('person.email', 'not like', STAND_IN).orderBy('person.role').orderBy('person.name')
      if (ids) q = q.where('person.id', 'in', ids)
      const people = await q.execute()
      const perms = people.length ? await db.selectFrom('permission').selectAll().where('person_id', 'in', people.map((p) => p.id)).execute() : []
      const aliases = people.length ? await db.selectFrom('person_alias').select(['email', 'person_id']).where('person_id', 'in', people.map((p) => p.id)).orderBy('email').execute() : []
      return people.map((p) => ({
        id: p.id, email: p.email, name: p.name, role: p.role, active: p.active,
        member: p.member_id ? { id: p.member_id, name: `${p.first_name} ${p.last_name ?? ''}`.trim() } : null,
        permissions: PERMISSIONS.filter((x) => perms.some((r) => r.person_id === p.id && r.permission === x)),
        otherEmails: aliases.filter((a) => a.person_id === p.id).map((a) => a.email),
      }))
    }

    /** What the input comes to, or why it cannot be. Permissions are a leader's only. */
    async function checked(b: PersonInput) {
      const email = b.email.trim().toLowerCase()
      if (email.endsWith('@test.invalid')) return 'That address is kept for testing.'
      const memberId = b.memberId || null
      if (memberId && !(await db.selectFrom('member').select('id').where('id', '=', memberId).executeTakeFirst())) return 'No such member.'
      const permissions = staff(b.role) ? withBasic(PERMISSIONS.filter((p) => b.permissions.includes(p))) : []
      const otherEmails = b.otherEmails ? [...new Set(b.otherEmails.map((e) => e.trim().toLowerCase()))].filter((e) => e !== email) : undefined
      if (otherEmails?.some((e) => e.endsWith('@test.invalid'))) return 'That address is kept for testing.'
      return { email, name: b.name.trim(), role: b.role, memberId, permissions, active: b.active, otherEmails }
    }
    /** An address belongs to one person only: as their main one or as another they sign in with. */
    async function taken(emails: string[], personId: number | null) {
      if (!emails.length) return false
      const main = await db.selectFrom('person').select('id').where('email', 'in', emails).execute()
      const other = await db.selectFrom('person_alias').select('person_id').where('email', 'in', emails).execute()
      return main.some((p) => p.id !== personId) || other.some((a) => a.person_id !== personId)
    }
    async function setAliases(personId: number, emails: string[] | undefined) {
      if (!emails) return
      await db.deleteFrom('person_alias').where('person_id', '=', personId).execute()
      if (emails.length) await db.insertInto('person_alias').values(emails.map((email) => ({ email, person_id: personId }))).execute()
    }
    /**
     * The commissioner and the committee are on the roster too (as "other", outside the troop's counts),
     * so they can be written to and can answer for events. Made when the sign-in is; put away when it stops being one.
     */
    async function onRoster(personId: number, was: number | null) {
      const p = await db.selectFrom('person').select(['name', 'role', 'member_id']).where('id', '=', personId).executeTakeFirstOrThrow()
      const old = was ? await db.selectFrom('member').select(['id', 'kind']).where('id', '=', was).where('kind', '=', 'other').executeTakeFirst() : undefined
      if (approves(p.role) && !p.member_id) {
        const [first, ...rest] = p.name.trim().split(/\s+/)
        const id = old?.id ?? (await db.insertInto('member').values({ first_name: first || p.name, last_name: rest.join(' '), kind: 'other', role: 'other' }).returning('id').executeTakeFirstOrThrow()).id
        await db.updateTable('member').set({ status: 'active' }).where('id', '=', id).execute()
        await db.updateTable('person').set({ member_id: id }).where('id', '=', personId).execute()
      } else if (old && p.member_id !== old.id) {
        await db.updateTable('member').set({ status: 'withdrawn' }).where('id', '=', old.id).execute()
      }
    }
    async function setPermissions(personId: number, permissions: Permission[]) {
      await db.deleteFrom('permission').where('person_id', '=', personId).execute()
      if (permissions.length) await db.insertInto('permission').values(permissions.map((permission) => ({ person_id: personId, permission }))).execute()
    }

    app.get('/api/people', { schema: { response: { 200: Type.Array(PersonRow), 403: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'administer')) return reply.code(403).send(no)
      return list()
    })

    // Family addresses on the roster that cannot sign in yet.
    app.get('/api/people/families', { schema: { response: { 200: Type.Array(Type.Object({ email: Type.String(), youth: Type.Array(Type.String()) })), 403: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'administer')) return reply.code(403).send(no)
      const rows = await db.selectFrom('member_viewer').innerJoin('member', 'member.id', 'member_viewer.member_id').select(['member_viewer.email', 'member.first_name', 'member.last_name'])
        .where('member.status', '=', 'active').where('member_viewer.email', 'not in', db.selectFrom('person').select('email')).orderBy('member.last_name').orderBy('member.first_name').execute()
      const by = new Map<string, string[]>()
      for (const r of rows) by.set(r.email, [...(by.get(r.email) ?? []), `${r.first_name} ${r.last_name}`.trim()])
      return [...by].map(([email, youth]) => ({ email, youth }))
    })

    app.post('/api/people', { schema: { body: PersonInput, response: { 201: PersonRow, 400: Problem, 403: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.realMe ?? req.me!
      if (!has(req.me!, 'administer')) return reply.code(403).send(no)
      const v = await checked(req.body)
      if (typeof v === 'string') return reply.code(400).send({ error: v })
      if (await taken([v.email, ...(v.otherEmails ?? [])], null)) return reply.code(409).send({ error: 'That address is already on the list.' })
      const { id } = await db.insertInto('person').values({ email: v.email, name: v.name, role: v.role, member_id: v.memberId, active: v.active }).returning('id').executeTakeFirstOrThrow()
      await setPermissions(id, v.permissions)
      await setAliases(id, v.otherEmails)
      await onRoster(id, null)
      await audit(db, me, 'person added', { person: id, role: v.role, permissions: v.permissions })
      return reply.code(201).send((await list([id]))[0]!)
    })

    app.put('/api/people/:id', { schema: { params: Id, body: PersonInput, response: { 200: PersonRow, 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!has(me, 'administer')) return reply.code(403).send(no)
      const before = (await list([req.params.id]))[0]
      if (!before) return reply.code(404).send({ error: 'no such person' })
      const v = await checked(req.body)
      if (typeof v === 'string') return reply.code(400).send({ error: v })
      // Nobody locks themself out, and somebody can always administer.
      if (before.id === me.id && (!v.active || !staff(v.role) || !v.permissions.includes('administer'))) return reply.code(400).send({ error: 'You cannot take away your own access. Ask another administrator.' })
      if (await taken([v.email, ...(v.otherEmails ?? [])], before.id)) return reply.code(409).send({ error: 'That address is already on the list.' })
      await db.updateTable('person').set({ email: v.email, name: v.name, role: v.role, member_id: v.memberId, active: v.active }).where('id', '=', before.id).execute()
      await setPermissions(before.id, v.permissions)
      await setAliases(before.id, v.otherEmails)
      await onRoster(before.id, before.member?.id ?? null)
      await audit(db, me, 'person changed', { person: before.id, addresses: 1 + (v.otherEmails?.length ?? before.otherEmails.length), role: v.role, active: v.active, permissions: v.permissions, was: { role: before.role, active: before.active, permissions: before.permissions } })
      return (await list([before.id]))[0]!
    })

    // The same, from a member's page: their own sign-in, and a youth's family addresses.
    const roleOf = (kind: string): Role => (kind === 'leader' ? 'leader' : kind === 'youth' ? 'youth' : 'parent')
    async function access(memberId: number, me: number) {
      const m = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind']).where('id', '=', memberId).executeTakeFirst()
      if (!m) return null
      const own = (await list()).find((p) => p.member?.id === memberId) ?? null
      const viewers = m.kind === 'youth' ? await db.selectFrom('member_viewer').select('email').where('member_id', '=', memberId).orderBy('email').execute() : []
      const emails = viewers.map((v) => v.email)
      const people = emails.length ? await db.selectFrom('person').select(['email', 'name', 'active']).where('email', 'in', emails).execute() : []
      const siblings = emails.length ? await db.selectFrom('member_viewer').innerJoin('member', 'member.id', 'member_viewer.member_id').select(['member_viewer.email', 'member.first_name'])
        .where('member_viewer.email', 'in', emails).where('member.id', '!=', memberId).where('member.status', '=', 'active').orderBy('member.first_name').execute() : []
      return {
        member: m, role: roleOf(m.kind),
        own: own ? { id: own.id, email: own.email, active: own.active, permissions: own.permissions, me: own.id === me } : null,
        family: emails.map((email) => {
          const p = people.find((x) => x.email === email)
          return { email, name: p?.name ?? '', active: !!p?.active, signIn: !!p, others: siblings.filter((x) => x.email === email).map((x) => x.first_name) }
        }),
      }
    }
    const shown = (a: NonNullable<Awaited<ReturnType<typeof access>>>) => ({ own: a.own, role: a.role, family: a.family })

    app.get('/api/members/:id/access', { schema: { params: Id, response: { 200: MemberAccess, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'administer')) return reply.code(403).send(no)
      const a = await access(req.params.id, req.me!.id)
      return a ? shown(a) : reply.code(404).send({ error: 'no such member' })
    })

    // The member's own sign-in: made, changed, or (with an address already on the list and not tied to someone else) tied to them.
    app.put('/api/members/:id/access/own', { schema: { params: Id, body: OwnAccessInput, response: { 200: MemberAccess, 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!has(me, 'administer')) return reply.code(403).send(no)
      const a = await access(req.params.id, me.id)
      if (!a) return reply.code(404).send({ error: 'no such member' })
      const email = req.body.email.trim().toLowerCase()
      if (email.endsWith('@test.invalid')) return reply.code(400).send({ error: 'That address is kept for testing.' })
      const name = `${a.member.first_name} ${a.member.last_name}`.trim()
      const permissions = staff(a.role) ? withBasic(PERMISSIONS.filter((p) => req.body.permissions.includes(p))) : []
      const taken = await db.selectFrom('person').select(['id', 'member_id', 'role']).where('email', '=', email).executeTakeFirst()
      if (taken && taken.id !== a.own?.id && taken.member_id && taken.member_id !== a.member.id) return reply.code(409).send({ error: 'That address is the sign-in of someone else on the roster.' })
      // An address already on the list keeps a higher role: a leader stays a leader.
      const id = a.own?.id ?? taken?.id
      const role = taken?.role === 'leader' || approves(taken?.role) ? taken!.role : a.role
      if (id === me.id && (!req.body.active || !permissions.includes('administer'))) return reply.code(400).send({ error: 'You cannot take away your own access. Ask another administrator.' })
      if (a.own && taken && taken.id !== a.own.id) return reply.code(409).send({ error: 'That address is already on the list.' })
      let person = id
      if (person) await db.updateTable('person').set({ email, name, role, member_id: a.member.id, active: req.body.active }).where('id', '=', person).execute()
      else person = (await db.insertInto('person').values({ email, name, role, member_id: a.member.id, active: req.body.active }).returning('id').executeTakeFirstOrThrow()).id
      await setPermissions(person, staff(role) ? permissions : [])
      await audit(db, me, a.own ? 'person changed' : 'person added', { person, member: a.member.id, role, active: req.body.active, permissions })
      return shown((await access(a.member.id, me.id))!)
    })

    // A family address on a youth: it sees the youth, gets the troop's messages about them, and can sign in.
    app.put('/api/members/:id/access/family', { schema: { params: Id, body: FamilyAccessInput, response: { 200: MemberAccess, 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!has(me, 'administer')) return reply.code(403).send(no)
      const a = await access(req.params.id, me.id)
      if (!a) return reply.code(404).send({ error: 'no such member' })
      if (a.member.kind !== 'youth') return reply.code(400).send({ error: 'Family addresses are for youth.' })
      const email = req.body.email.trim().toLowerCase()
      if (email.endsWith('@test.invalid')) return reply.code(400).send({ error: 'That address is kept for testing.' })
      await db.insertInto('member_viewer').values({ member_id: a.member.id, email }).onConflict((oc) => oc.doNothing()).execute()
      const person = await db.selectFrom('person').select(['id', 'role']).where('email', '=', email).executeTakeFirst()
      const name = req.body.name.trim() || `Parent of ${a.member.first_name}`
      // A leader or commissioner who is also a parent keeps their own sign-in as it is.
      if (!person) await db.insertInto('person').values({ email, name, role: 'parent', active: req.body.active }).execute()
      else if (person.role === 'parent') await db.updateTable('person').set({ active: req.body.active, ...(req.body.name.trim() ? { name } : {}) }).where('id', '=', person.id).execute()
      await audit(db, me, 'family address set', { member: a.member.id, signIn: req.body.active, added: !a.family.some((f) => f.email === email) })
      return shown((await access(a.member.id, me.id))!)
    })

    app.delete('/api/members/:id/access/family', { schema: { params: Id, querystring: Type.Object({ email: Type.String({ maxLength: 200 }) }), response: { 200: MemberAccess, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!has(me, 'administer')) return reply.code(403).send(no)
      const a = await access(req.params.id, me.id)
      if (!a) return reply.code(404).send({ error: 'no such member' })
      const email = req.query.email.trim().toLowerCase()
      await db.deleteFrom('member_viewer').where('member_id', '=', a.member.id).where('email', '=', email).execute()
      // A parent with no youth left has nothing to sign in for.
      const left = await db.selectFrom('member_viewer').select('member_id').where('email', '=', email).executeTakeFirst()
      if (!left) await db.updateTable('person').set({ active: false }).where('email', '=', email).where('role', '=', 'parent').execute()
      await audit(db, me, 'family address removed', { member: a.member.id, signInOff: !left })
      return shown((await access(a.member.id, me.id))!)
    })
  }
}
