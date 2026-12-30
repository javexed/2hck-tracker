// Notes, photos and the roll-over.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number, lee: number
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('made-up picture')])
const bytes = { 'content-type': 'application/octet-stream' }
beforeAll(async () => {
  t = await setup('memberextras')
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'private'])
  await t.person('basic@example.com', 'leader', ['basic'])
  // Every leader sees private details; a committee member given the roster alone does not.
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('mum@example.com', 'parent', [])
  await t.person('other@example.com', 'parent', [])
  const m = await t.db.insertInto('member').values([{ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }, { first_name: 'Lee', last_name: 'L', kind: 'youth', role: 'scout' }]).returning('id').execute()
  ;[kim, lee] = [m[0]!.id, m[1]!.id]
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
})
afterAll(async () => t?.close())

describe('notes on a member', () => {
  it('are for leaders who may see private details, and are stored sealed', async () => {
    expect((await t.as('roster@example.com', 'POST', `/api/members/${kim}/notes`, { body: 'x' })).statusCode).toBe(404)
    expect((await t.as('mum@example.com', 'GET', `/api/members/${kim}/notes`)).statusCode).toBe(404)
    const notes = (await t.as('admin@example.com', 'POST', `/api/members/${kim}/notes`, { body: 'Needs a quiet tent.' })).json()
    expect(notes).toMatchObject([{ body: 'Needs a quiet tent.' }])
    const stored = await t.db.selectFrom('member_note').select('body').executeTakeFirstOrThrow()
    expect(stored.body.toString('latin1')).not.toContain('quiet tent')
    expect((await t.as('admin@example.com', 'DELETE', `/api/members/${kim}/notes/${notes[0].id}`)).json()).toEqual([])
  })
})
describe('a photo', () => {
  it('is added by a parent for their own youth, or a leader who administers', async () => {
    expect((await t.as('other@example.com', 'PUT', `/api/members/${kim}/photo`, jpeg, bytes)).statusCode).toBe(404)
    expect((await t.as('basic@example.com', 'PUT', `/api/members/${kim}/photo`, jpeg, bytes)).statusCode).toBe(404)
    expect((await t.as('mum@example.com', 'PUT', `/api/members/${kim}/photo`, Buffer.from('<svg>'), bytes)).statusCode).toBe(400)
    expect((await t.as('mum@example.com', 'PUT', `/api/members/${kim}/photo`, jpeg, bytes)).statusCode).toBe(204)
    expect((await t.as('mum@example.com', 'GET', `/api/members/${kim}`)).json()).toMatchObject({ hasPhoto: true, photoEdit: true })
  })
  it('is seen by leaders and the family only, and is stored sealed', async () => {
    const r = await t.as('basic@example.com', 'GET', `/api/members/${kim}/photo`)
    expect(r.rawPayload.equals(jpeg)).toBe(true)
    expect(r.headers['content-type']).toBe('image/jpeg')
    expect((await t.as('other@example.com', 'GET', `/api/members/${kim}/photo`)).statusCode).toBe(404)
    const stored = await t.db.selectFrom('member').select('photo').where('id', '=', kim).executeTakeFirstOrThrow()
    expect(stored.photo!.includes(Buffer.from('made-up picture'))).toBe(false)
    expect((await t.as('admin@example.com', 'DELETE', `/api/members/${kim}/photo`)).statusCode).toBe(204)
    expect((await t.as('basic@example.com', 'GET', `/api/members/${kim}/photo`)).statusCode).toBe(404)
  })
})
describe('the roll-over', () => {
  it('marks those who moved up or left, once, for a leader who administers', async () => {
    const body = { on: '2027-06-30', changes: [{ memberId: lee, status: 'moved_up' }] }
    expect((await t.as('basic@example.com', 'POST', '/api/rollover', body)).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'POST', '/api/rollover', body)).json()).toEqual({ changed: 1 })
    expect((await t.as('admin@example.com', 'POST', '/api/rollover', body)).json()).toEqual({ changed: 0 })
    expect((await t.as('admin@example.com', 'GET', `/api/members/${lee}`)).json()).toMatchObject({ status: 'moved_up', leftOn: '2027-06-30', patrolId: null })
  })
})
