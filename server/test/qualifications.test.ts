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
  it('say which Scouters are ready: registered, and holding what is required, in date', async () => {
    expect((await t.as('mum@example.com', 'GET', '/api/reports/readiness')).statusCode).toBe(403)
    const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10)
    const q = async (name: string, short: string) => (await t.db.insertInto('qualification').values({ name, short, required: true, term_years: 3 }).returning('id').executeTakeFirstOrThrow()).id
    const prc = await q('Police Records Check', 'PRC'), prc2 = await q('Police Records Check', 'PRC'), ris = await q('Respect in Sport', 'RIS')
    const scouter = async (first_name: string, held: [number, string | null][], registration_status: string | null = null) => {
      const id = (await t.db.insertInto('member').values({ first_name, last_name: 'R', kind: 'leader', role: 'scouter', registration_status, registration_seen_on: registration_status ? day(0) : null }).returning('id').executeTakeFirstOrThrow()).id
      for (const [qualification_id, expires_on] of held) await t.db.insertInto('member_qualification').values({ member_id: id, qualification_id, expires_on }).execute()
    }
    await scouter('Fine', [[prc, day(400)], [ris, null]], 'Active')
    await scouter('Soon', [[prc2, day(30)], [ris, day(400)]]) // the other section's copy of the same type counts
    await scouter('Lapsed', [[prc, day(-5)], [ris, day(400)]], 'Active')
    await scouter('Pending', [[prc, day(400)], [ris, day(400)]], 'Pending')
    const seen = (await t.as('gc@example.com', 'GET', '/api/reports/readiness')).json()
    expect(seen.required).toEqual([{ short: 'PRC', name: 'Police Records Check' }, { short: 'RIS', name: 'Respect in Sport' }])
    const of = (name: string) => seen.people.find((p: { name: string }) => p.name === name)
    expect(of('Fine R')).toMatchObject({ ready: true, items: [{ state: 'ok' }, { state: 'ok', expiresOn: null }], registration: { status: 'Active' } })
    expect(of('Soon R')).toMatchObject({ ready: true, items: [{ state: 'soon' }, { state: 'ok' }], registration: null })
    expect(of('Lapsed R')).toMatchObject({ ready: false, items: [{ state: 'expired' }, { state: 'ok' }] })
    expect(of('Pending R')).toMatchObject({ ready: false, items: [{ state: 'ok' }, { state: 'ok' }] })
    expect(of('Lee L')).toMatchObject({ ready: false, items: [{ state: 'missing', expiresOn: null }, { state: 'missing' }] })
  })
})
