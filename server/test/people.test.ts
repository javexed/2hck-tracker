// Managing who can sign in: for "administer" only, and never locking yourself out.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let lee: number
beforeAll(async () => {
  t = await setup('people')
  await t.person('admin@example.com', 'leader', ['administer', 'basic'])
  await t.person('helper@example.com', 'leader', ['basic', 'private'])
  const m = await t.db.insertInto('member').values([{ first_name: 'Lee', last_name: 'L', kind: 'leader', role: 'contact_scouter' }, { first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }]).returning('id').execute()
  lee = m[0]!.id
  await t.db.insertInto('member_viewer').values([{ member_id: m[1]!.id, email: 'mum@example.com' }, { member_id: m[1]!.id, email: 'dad@example.com' }]).execute()
})
afterAll(async () => t?.close())
const input = (more: object = {}) => ({ email: 'Lee@Example.com', name: 'Lee L', role: 'leader', memberId: lee, permissions: ['basic', 'badges', 'nonsense'], active: true, ...more })

describe('people', () => {
  it('are managed by administrators only', async () => {
    expect((await t.as('helper@example.com', 'GET', '/api/people')).statusCode).toBe(403)
    expect((await t.as('helper@example.com', 'POST', '/api/people', input())).statusCode).toBe(403)
    expect((await t.as('helper@example.com', 'PUT', '/api/people/1', input())).statusCode).toBe(403)
  })
  it('can be added with a role, permissions and their roster member, and then sign in', async () => {
    const made = await t.as('admin@example.com', 'POST', '/api/people', input())
    expect(made.statusCode).toBe(201)
    expect(made.json()).toMatchObject({ email: 'lee@example.com', role: 'leader', member: { id: lee, name: 'Lee L' }, permissions: ['basic', 'badges'] })
    expect((await t.as('lee@example.com', 'GET', '/api/me')).json()).toMatchObject({ role: 'leader', permissions: expect.arrayContaining(['basic', 'badges']) })
    expect((await t.as('admin@example.com', 'POST', '/api/people', input())).statusCode).toBe(409)
    const gc = (await t.as('admin@example.com', 'POST', '/api/people', input({ email: 'gc@example.com', name: 'G C', role: 'commissioner', memberId: 0 }))).json()
    // The commissioner and the committee keep the permissions they are given; on the roster as themself.
    expect([gc.role, gc.permissions, gc.member?.name]).toEqual(['commissioner', ['basic', 'badges'], 'G C'])
    expect((await t.as('gc@example.com', 'GET', '/api/members')).statusCode).toBe(200)
    // Without any, they see only themself.
    const cm = (await t.as('admin@example.com', 'POST', '/api/people', input({ email: 'cm@example.com', name: 'C M', role: 'committee', memberId: 0, permissions: [] }))).json()
    expect(cm.permissions).toEqual([])
    expect((await t.as('cm@example.com', 'GET', '/api/members')).json().map((m: { lastName: string }) => m.lastName)).toEqual(['M'])
    await t.db.deleteFrom('person').where('id', '=', cm.id).execute()
    await t.db.deleteFrom('member').where('id', '=', cm.member.id).execute()
  })
  it('can be changed and switched off', async () => {
    const id = (await t.as('admin@example.com', 'GET', '/api/people')).json().find((p: { email: string }) => p.email === 'lee@example.com').id
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${id}`, input({ permissions: ['basic'], active: false }))).json()).toMatchObject({ active: false, permissions: ['basic'] })
    expect((await t.as('lee@example.com', 'GET', '/api/me')).statusCode).toBe(403)
  })
  it('never let an administrator lock themself out', async () => {
    const me = (await t.as('admin@example.com', 'GET', '/api/me')).json()
    const mine = { email: me.email, name: me.name, role: 'leader', memberId: 0, permissions: ['basic'], active: true }
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${me.id}`, mine)).statusCode).toBe(400)
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${me.id}`, { ...mine, permissions: ['administer', 'basic'], active: false })).statusCode).toBe(400)
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${me.id}`, { ...mine, permissions: ['administer', 'basic', 'money'] })).statusCode).toBe(200)
  })
  it('list family addresses that cannot sign in yet', async () => {
    expect((await t.as('admin@example.com', 'GET', '/api/people/families')).json()).toEqual([{ email: 'mum@example.com', youth: ['Kim K'] }, { email: 'dad@example.com', youth: ['Kim K'] }].sort((a, b) => 0))
    await t.as('admin@example.com', 'POST', '/api/people', { email: 'mum@example.com', name: 'Mum', role: 'parent', memberId: 0, permissions: [], active: true })
    expect((await t.as('admin@example.com', 'GET', '/api/people/families')).json().map((f: { email: string }) => f.email)).toEqual(['dad@example.com'])
  })
})

describe('a permission that needs the roster', () => {
  it('brings "basic" with it', async () => {
    const made = (await t.as('admin@example.com', 'POST', '/api/people', input({ email: 'badges-only@example.com', name: 'Bo B', memberId: 0, permissions: ['badges'] }))).json()
    const row = (await t.as('admin@example.com', 'GET', '/api/people')).json().find((p: { email: string }) => p.email === 'badges-only@example.com')
    expect(made && row.permissions.sort()).toEqual(['badges', 'basic'])
    await t.as('admin@example.com', 'POST', '/api/people', input({ email: 'it-only@example.com', name: 'It I', memberId: 0, permissions: ['it'] }))
    expect((await t.as('admin@example.com', 'GET', '/api/people')).json().find((p: { email: string }) => p.email === 'it-only@example.com').permissions).toEqual(['it'])
  })
})

describe('the commissioner and the committee', () => {
  const kev = (more: object = {}) => ({ email: 'kev@example.com', name: 'Kev Group Person', role: 'commissioner', memberId: 0, permissions: [], active: true, ...more })
  const entry = async () => t.db.selectFrom('person').innerJoin('member', 'member.id', 'person.member_id').select(['person.id as person', 'member.id', 'member.first_name', 'member.last_name', 'member.kind', 'member.status']).where('person.email', '=', 'kev@example.com').executeTakeFirst()
  it('get a roster entry outside the troop, kept when the role changes between the two', async () => {
    expect((await t.as('admin@example.com', 'POST', '/api/people', kev())).statusCode).toBe(201)
    const first = (await entry())!
    expect(first).toMatchObject({ first_name: 'Kev', last_name: 'Group Person', kind: 'other', status: 'active' })
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${first.person}`, kev({ role: 'committee' }))).statusCode).toBe(200)
    expect((await entry())!.id).toBe(first.id)
  })
  it('can be written to, and answer for an event themselves', async () => {
    await t.db.insertInto('permission').values({ person_id: (await t.db.selectFrom('person').select('id').where('email', '=', 'admin@example.com').executeTakeFirstOrThrow()).id, permission: 'messages' }).execute()
    const group = await t.as('admin@example.com', 'POST', '/api/messages/preview', { kind: 'group' })
    expect(group.json()).toMatchObject({ label: 'Commissioner and committee', people: 2, emails: 2 })
    const all = await t.as('admin@example.com', 'POST', '/api/messages/preview', { kind: 'scouters' })
    expect(all.json().people).toBeGreaterThan(1)
    const e = await t.db.insertInto('event').values({ title: 'Gathering', starts_at: new Date(Date.now() + 86400_000), signups_open: true, leaders_only: true }).returning('id').executeTakeFirstOrThrow()
    const me = (await entry())!
    expect((await t.as('kev@example.com', 'PUT', `/api/events/${e.id}/answers/${me.id}`, { answer: 'yes' })).statusCode).toBe(204)
  })
  it('leave the roster when they stop being either', async () => {
    const me = (await entry())!
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${me.person}`, kev({ role: 'parent' }))).statusCode).toBe(200)
    expect(await t.db.selectFrom('member').select('status').where('id', '=', me.id).executeTakeFirstOrThrow()).toEqual({ status: 'withdrawn' })
  })
})

describe('someone who signs in with more than one address', () => {
  it('is the same person on each, and an address belongs to one person only', async () => {
    const pat = (await t.as('admin@example.com', 'POST', '/api/people', { email: 'pat@example.com', name: 'Pat P', role: 'committee', memberId: 0, permissions: [], active: true, otherEmails: ['Pat@Work.example', 'pat@example.com'] })).json()
    expect(pat.otherEmails).toEqual(['pat@work.example'])
    const home = (await t.as('pat@example.com', 'GET', '/api/me')).json()
    const work = (await t.as('pat@work.example', 'GET', '/api/me')).json()
    expect(work).toEqual(home)
    expect(work).toMatchObject({ id: pat.id, email: 'pat@example.com', role: 'committee' })
    // Taken as someone's main or other address, it cannot be given to another.
    const other = { email: 'new@example.com', name: 'New N', role: 'parent', memberId: 0, permissions: [], active: true }
    expect((await t.as('admin@example.com', 'POST', '/api/people', { ...other, email: 'pat@work.example' })).statusCode).toBe(409)
    expect((await t.as('admin@example.com', 'POST', '/api/people', { ...other, otherEmails: ['pat@example.com'] })).statusCode).toBe(409)
    // Left out of a change, the other addresses stay; an empty list takes them away; switched off, neither address gets in.
    const base = { email: 'pat@example.com', name: 'Pat P', role: 'committee', memberId: pat.member.id, permissions: [], active: true }
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${pat.id}`, base)).json().otherEmails).toEqual(['pat@work.example'])
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${pat.id}`, { ...base, active: false })).statusCode).toBe(200)
    expect((await t.as('pat@work.example', 'GET', '/api/me')).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'PUT', `/api/people/${pat.id}`, { ...base, otherEmails: [] })).json().otherEmails).toEqual([])
    expect((await t.as('pat@work.example', 'GET', '/api/me')).statusCode).toBe(403)
    expect((await t.as('pat@example.com', 'GET', '/api/me')).statusCode).toBe(200)
  })
})
