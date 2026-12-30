// Qualifications: who looks, who records, and what the activity form shows.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let lee: number, sfa: number, wb: number
beforeAll(async () => {
  t = await setup('qualifications')
  await t.person('leader@example.com', 'leader', ['basic'])
  await t.person('gc@example.com', 'commissioner', [])
  await t.person('mum@example.com', 'parent', [])
  lee = (await t.db.insertInto('member').values({ first_name: 'Lee', last_name: 'L', kind: 'leader', role: 'scouter' }).returning('id').executeTakeFirstOrThrow()).id
})
afterAll(async () => t?.close())
const type = (name: string, termYears: number, category = '') => ({ name, short: '', category, termYears, required: false, retired: false })

describe('qualifications', () => {
  it('are seen by leaders and the commissioner, not by families', async () => {
    expect((await t.as('mum@example.com', 'GET', '/api/qualifications')).statusCode).toBe(403)
    const seen = (await t.as('gc@example.com', 'GET', '/api/qualifications')).json()
    expect(seen.may.change).toBe(false)
    expect(seen.people.map((p: { name: string }) => p.name)).toEqual(['Lee L']) // every active Scouter, with nothing yet
    expect((await t.as('gc@example.com', 'POST', '/api/qualifications', type('X', 0))).statusCode).toBe(403)
  })
  it('are recorded by leaders, with a date only when the type runs out', async () => {
    let all = (await t.as('leader@example.com', 'POST', '/api/qualifications', type('Standard First Aid', 3, 'First Aid'))).json()
    sfa = all.types[0].id
    all = (await t.as('leader@example.com', 'POST', '/api/qualifications', type('Wood Badge I', 0))).json()
    wb = all.types.find((x: { name: string }) => x.name === 'Wood Badge I').id
    await t.as('leader@example.com', 'PUT', `/api/members/${lee}/qualifications/${sfa}`, { expiresOn: '2028-03-01', notes: '' })
    all = (await t.as('leader@example.com', 'PUT', `/api/members/${lee}/qualifications/${wb}`, { expiresOn: '2028-03-01', notes: 'Gilwell' })).json()
    expect(all.people[0].held).toEqual(expect.arrayContaining([{ qualificationId: sfa, expiresOn: '2028-03-01', notes: '' }, { qualificationId: wb, expiresOn: null, notes: 'Gilwell' }]))
    all = (await t.as('leader@example.com', 'DELETE', `/api/members/${lee}/qualifications/${wb}`)).json()
    expect(all.people[0].held).toHaveLength(1)
  })
  it('show on the activity form as first aid in date on the day', async () => {
    await t.person('sched@example.com', 'leader', ['basic', 'schedule'])
    const event = async (at: string) => {
      const id = (await t.db.insertInto('event').values({ title: 'Hike', starts_at: new Date(at) }).returning('id').executeTakeFirstOrThrow()).id
      await t.db.insertInto('event_signup').values({ event_id: id, member_id: lee, answer: 'yes' }).execute()
      return (await t.as('sched@example.com', 'GET', `/api/events/${id}/form`)).json().attendees[0].firstAid
    }
    expect(await event('2027-06-01T14:00:00Z')).toBe('Standard First Aid')
    expect(await event('2028-06-01T14:00:00Z')).toBe('') // run out by then
  })
})
