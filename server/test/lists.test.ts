// Saved lists of people and message templates.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number, lee: number
beforeAll(async () => {
  t = await setup('lists', { messaging: 'test' })
  await t.person('msg@example.com', 'leader', ['basic', 'messages'])
  await t.person('basic@example.com', 'committee', ['basic']) // a leader has every leader's permission; a committee member only what is ticked
  const m = await t.db.insertInto('member').values([{ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }, { first_name: 'Lee', last_name: 'L', kind: 'youth', role: 'scout' }]).returning('id').execute()
  ;[kim, lee] = [m[0]!.id, m[1]!.id]
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
})
afterAll(async () => t?.close())

describe('a saved list', () => {
  it('is kept by leaders who send messages, and saving the name again replaces it', async () => {
    expect((await t.as('basic@example.com', 'POST', '/api/lists', { name: 'Paddlers', memberIds: [kim] })).statusCode).toBe(403)
    await t.as('msg@example.com', 'POST', '/api/lists', { name: 'Paddlers', memberIds: [kim, lee] })
    const lists = (await t.as('msg@example.com', 'POST', '/api/lists', { name: 'Paddlers', memberIds: [kim, 9999] })).json()
    expect(lists).toMatchObject([{ name: 'Paddlers', memberIds: [kim] }])
  })
  it('can be written to', async () => {
    const [list] = (await t.as('msg@example.com', 'GET', '/api/lists')).json()
    expect((await t.as('msg@example.com', 'POST', '/api/messages/preview', { kind: 'list', listId: list.id })).json()).toMatchObject({ label: 'Paddlers', people: 1, emails: 1 })
    expect((await t.as('msg@example.com', 'POST', '/api/messages/preview', { kind: 'list' })).statusCode).toBe(400)
    expect((await t.as('msg@example.com', 'DELETE', `/api/lists/${list.id}`)).json()).toEqual([])
  })
})
describe('a template', () => {
  it('is saved, replaced by name and removed', async () => {
    const base = { name: 'Camp reminder', subject: 'Camp this weekend', body: 'Bring…', smsText: '' }
    await t.as('msg@example.com', 'POST', '/api/templates', base)
    const all = (await t.as('msg@example.com', 'POST', '/api/templates', { ...base, body: 'Bring a mug.' })).json()
    expect(all).toMatchObject([{ name: 'Camp reminder', body: 'Bring a mug.' }])
    expect((await t.as('basic@example.com', 'GET', '/api/templates')).statusCode).toBe(403)
    expect((await t.as('msg@example.com', 'DELETE', `/api/templates/${all[0].id}`)).json()).toEqual([])
  })
})
