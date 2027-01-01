// What a type of event usually covers, a section; and the copy that keeps a Scouter from writing to a youth alone.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number, lee: number
const CUBS = { 'x-section': '2' }
const message = (memberIds: number[]) => ({ audience: { kind: 'members', memberIds }, subject: 'Your knots', body: 'Well done on Tuesday.', smsText: '', urgent: false })

beforeAll(async () => {
  t = await setup('typedefaults', { messaging: 'test' })
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'schedule', 'messages'])
  const scouter = async (email: string, permissions: Parameters<typeof t.person>[2]) => {
    const id = await t.person(email, 'leader', permissions)
    const m = (await t.db.insertInto('member').values({ first_name: email.split('@')[0]!, last_name: 'L', kind: 'leader', role: 'scouter', section_id: 3 }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.updateTable('person').set({ member_id: m }).where('id', '=', id).execute()
    return id
  }
  await scouter('one@example.com', ['basic', 'schedule', 'messages'])
  // A Scouter who plans events but is not a Senior Scouter.
  await t.db.deleteFrom('permission').where('person_id', '=', await scouter('two@example.com', ['basic', 'schedule'])).where('permission', '=', 'senior').execute()
  await t.person('mum@example.com', 'parent')
  const youth = async (first: string) => (await t.db.insertInto('member').values({ first_name: first, last_name: 'Y', kind: 'youth', role: 'scout', section_id: 3 }).returning('id').executeTakeFirstOrThrow()).id
  kim = await youth('Kim'); lee = await youth('Lee')
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
  for (const [m, email] of [[kim, 'kim@example.com'], [lee, 'lee@example.com']] as const) await t.db.insertInto('member_email').values({ member_id: m, email }).execute()
  await t.db.insertInto('badge').values({ id: 'camping', name: 'Camping', short_name: 'Camping', type: 'OAS' }).execute()
  await t.db.insertInto('requirement').values([{ id: 'camping.1', badge_id: 'camping', code: '1', text: 'Pitch a tent', position: 1 }, { id: 'camping.2', badge_id: 'camping', code: '2', text: 'Light a stove', position: 2 }]).execute()
})
afterAll(async () => t?.close())

describe('the usual badge work for a type of event', () => {
  it('is set by a Senior Scouter for their section, and read by those who plan events', async () => {
    expect((await t.as('one@example.com', 'GET', '/api/event-defaults')).json()).toEqual([])
    const set = await t.as('one@example.com', 'PUT', '/api/event-defaults', { kind: 'Camp', requirementIds: ['camping.1', 'camping.2', 'gone.9'] })
    expect([set.statusCode, set.json()]).toEqual([200, [{ kind: 'Camp', requirements: [{ id: 'camping.1', badgeId: 'camping' }, { id: 'camping.2', badgeId: 'camping' }] }]])
    expect((await t.as('admin@example.com', 'GET', '/api/event-defaults', undefined, CUBS)).json()).toEqual([])
    expect((await t.as('one@example.com', 'PUT', '/api/event-defaults', { kind: 'Picnic', requirementIds: ['camping.1'] })).statusCode).toBe(400)
    expect((await t.as('two@example.com', 'PUT', '/api/event-defaults', { kind: 'Camp', requirementIds: [] })).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'GET', '/api/event-defaults')).statusCode).toBe(403)
    // None ticked clears it.
    expect((await t.as('one@example.com', 'PUT', '/api/event-defaults', { kind: 'Camp', requirementIds: [] })).json()).toEqual([])
  })
})

describe('a message to a youth with no parent on file', () => {
  const copies = async () => (await t.db.selectFrom('wire').select(['email', 'body']).where('subject', '=', 'Copy: Your knots').orderBy('email').execute())
  it('is not copied when a parent is reached alongside', async () => {
    const seen = (await t.as('one@example.com', 'POST', '/api/messages/preview', message([kim]).audience)).json()
    expect(seen.alone).toEqual([])
    expect((await t.as('one@example.com', 'POST', '/api/messages', message([kim]))).statusCode).toBe(201)
    expect(await copies()).toEqual([])
  })
  it('warns the sender and copies the section’s other Scouters', async () => {
    const seen = (await t.as('one@example.com', 'POST', '/api/messages/preview', message([kim, lee]).audience)).json()
    expect(seen.alone).toEqual(['Lee Y'])
    expect((await t.as('one@example.com', 'POST', '/api/messages', message([kim, lee]))).statusCode).toBe(201)
    const got = await copies()
    expect(got.map((c) => c.email)).toEqual(['two@example.com'])
    expect(got[0]!.body).toContain('one sent this to Lee Y, who has no parent or guardian address on file.')
    expect(got[0]!.body).toContain('Well done on Tuesday.')
  })
})
