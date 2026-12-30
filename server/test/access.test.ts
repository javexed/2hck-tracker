// Sign-ins managed from a member's page: their own, a youth's family addresses, and following the roster.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let lee: number, kim: number, sam: number, adminMember: number
const member = (first: string, more: object = {}) => ({
  firstName: first, lastName: 'T', kind: 'youth', role: 'scout', patrolId: null, status: 'active', birthdate: null, joinedOn: null, leftOn: null,
  scoutingSince: null, membershipNumber: null, photoConsent: false, emails: [], ...more,
})
beforeAll(async () => {
  t = await setup('access')
  await t.person('admin@example.com', 'leader', ['administer', 'basic'])
  await t.person('helper@example.com', 'leader', ['basic'])
  const m = await t.db.insertInto('member').values([
    { first_name: 'Lee', last_name: 'L', kind: 'leader', role: 'scouter' }, { first_name: 'Kim', last_name: 'T', kind: 'youth', role: 'scout' },
    { first_name: 'Sam', last_name: 'T', kind: 'youth', role: 'scout' }, { first_name: 'Ada', last_name: 'A', kind: 'leader', role: 'scouter' },
  ]).returning('id').execute()
  ;[lee, kim, sam, adminMember] = m.map((x) => x.id) as [number, number, number, number]
})
afterAll(async () => t?.close())
const own = (id: number, body: object) => t.as('admin@example.com', 'PUT', `/api/members/${id}/access/own`, body)
const family = (id: number, body: object) => t.as('admin@example.com', 'PUT', `/api/members/${id}/access/family`, body)

describe('sign-ins on a member page', () => {
  it('are for administrators only', async () => {
    expect((await t.as('helper@example.com', 'GET', `/api/members/${lee}/access`)).statusCode).toBe(403)
    expect((await t.as('helper@example.com', 'PUT', `/api/members/${lee}/access/own`, { email: 'x@example.com', active: true, permissions: [] })).statusCode).toBe(403)
    expect((await t.as('helper@example.com', 'PUT', `/api/members/${kim}/access/family`, { email: 'x@example.com', name: '', active: true })).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'GET', `/api/members/${lee}/access`)).json()).toEqual({ own: null, role: 'leader', family: [] })
  })
  it('gives a leader a sign-in with permissions, the role coming from the roster', async () => {
    const r = await own(lee, { email: 'Lee@Example.com', active: true, permissions: ['basic', 'badges', 'nonsense'] })
    expect(r.json().own).toMatchObject({ email: 'lee@example.com', active: true, permissions: ['basic', 'badges'], me: false })
    expect((await t.as('lee@example.com', 'GET', '/api/me')).json()).toMatchObject({ name: 'Lee L', role: 'leader', permissions: expect.arrayContaining(['basic', 'badges']) })
    // The same address cannot be someone else's.
    expect((await own(kim, { email: 'lee@example.com', active: true, permissions: [] })).statusCode).toBe(409)
  })
  it('gives a scout a sign-in with no permissions', async () => {
    const r = await own(kim, { email: 'kim@example.com', active: true, permissions: ['administer'] })
    expect(r.json()).toMatchObject({ role: 'youth', own: { email: 'kim@example.com', permissions: [] } })
    expect((await t.as('kim@example.com', 'GET', '/api/me')).json()).toMatchObject({ role: 'youth', permissions: [] })
  })
  it('ties an address already on the list to the member, and nobody locks themself out', async () => {
    expect((await own(adminMember, { email: 'admin@example.com', active: true, permissions: ['basic'] })).statusCode).toBe(400)
    const r = await own(adminMember, { email: 'admin@example.com', active: true, permissions: ['administer', 'basic'] })
    expect(r.json().own).toMatchObject({ email: 'admin@example.com', me: true })
    expect((await own(adminMember, { email: 'admin@example.com', active: false, permissions: ['administer'] })).statusCode).toBe(400)
  })
  it('adds a family address and its sign-in in one step', async () => {
    expect((await family(lee, { email: 'mum@example.com', name: '', active: true })).statusCode).toBe(400)
    const r = await family(kim, { email: 'Mum@Example.com', name: 'Mum T', active: true })
    expect(r.json().family).toEqual([{ email: 'mum@example.com', name: 'Mum T', active: true, signIn: true, others: [] }])
    await family(sam, { email: 'mum@example.com', name: '', active: true })
    expect((await t.as('mum@example.com', 'GET', '/api/me')).json()).toMatchObject({ role: 'parent', name: 'Mum T' })
    expect((await t.as('mum@example.com', 'GET', '/api/members')).json().map((m: { firstName: string }) => m.firstName).sort()).toEqual(['Kim', 'Sam'])
    expect((await t.as('admin@example.com', 'GET', `/api/members/${kim}/access`)).json().family[0].others).toEqual(['Sam'])
    // A leader who is also a parent keeps their leader sign-in.
    await family(kim, { email: 'lee@example.com', name: '', active: false })
    expect((await t.as('lee@example.com', 'GET', '/api/me')).json()).toMatchObject({ role: 'leader' })
    // Switching a parent's sign-in off.
    await family(kim, { email: 'mum@example.com', name: '', active: false })
    expect((await t.as('mum@example.com', 'GET', '/api/me')).statusCode).toBe(403)
    await family(kim, { email: 'mum@example.com', name: '', active: true })
  })
  it('switches sign-ins off when a member leaves, a parent only with the last active youth', async () => {
    expect((await t.as('admin@example.com', 'PUT', `/api/members/${kim}`, member('Kim', { status: 'withdrawn' }))).statusCode).toBe(200)
    expect((await t.as('kim@example.com', 'GET', '/api/me')).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'GET', '/api/me')).statusCode).toBe(200)
    expect((await t.as('lee@example.com', 'GET', '/api/me')).statusCode).toBe(200)
    await t.as('admin@example.com', 'PUT', `/api/members/${sam}`, member('Sam', { status: 'moved_up' }))
    expect((await t.as('mum@example.com', 'GET', '/api/me')).statusCode).toBe(403)
  })
  it('removes a family address, and the sign-in with the last one', async () => {
    await family(sam, { email: 'dad@example.com', name: '', active: true })
    const r = await t.as('admin@example.com', 'DELETE', `/api/members/${sam}/access/family?email=dad@example.com`)
    expect(r.json().family.map((f: { email: string }) => f.email)).toEqual(['mum@example.com'])
    expect((await t.as('dad@example.com', 'GET', '/api/me')).statusCode).toBe(403)
  })
  it('lets a commissioner who is also a parent see their own youth, and nobody else', async () => {
    await t.person('gc@example.com', 'commissioner')
    expect((await t.as('gc@example.com', 'GET', '/api/members')).json()).toEqual([])
    await t.db.updateTable('member').set({ status: 'active' }).where('id', '=', sam).execute()
    await family(sam, { email: 'gc@example.com', name: '', active: true })
    expect((await t.as('gc@example.com', 'GET', '/api/me')).json()).toMatchObject({ role: 'commissioner' })
    expect((await t.as('gc@example.com', 'GET', '/api/members')).json().map((m: { firstName: string }) => m.firstName)).toEqual(['Sam'])
    expect((await t.as('gc@example.com', 'GET', `/api/members/${kim}`)).statusCode).toBe(404)
  })
})
