// "I have sent the e-transfer": a family says so, and whoever handles money says whether it arrived.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number
beforeAll(async () => {
  t = await setup('etransfer')
  await t.person('treasurer@example.com', 'leader')
  await t.db.deleteFrom('permission').where('person_id', '=', await t.person('helper@example.com', 'leader')).execute() // a plain Scouter
  await t.person('mum@example.com', 'parent')
  await t.person('other@example.com', 'parent')
  kim = (await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'Tran', kind: 'youth', role: 'scout' } as never).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
  const camp = await t.db.insertInto('event').values({ title: 'Camp', starts_at: new Date(Date.now() + 86400000), cost_youth_cents: 4500, sections: [3] } as never).returning('id').executeTakeFirstOrThrow()
  await t.db.insertInto('event_signup').values({ event_id: camp.id, member_id: kim, answer: 'yes', st_section: null, st_status: null }).execute()
  await t.db.insertInto('payment_account').values({ section_id: 3, etransfer_email: 'treasurer@example.com' } as never).execute()
})
afterAll(async () => t?.close())

describe('an e-transfer said sent', () => {
  it('waits, once, without counting as paid', async () => {
    expect((await t.as('other@example.com', 'POST', `/api/members/${kim}/pay/etransfer`)).statusCode).toBe(404)
    const first = await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/etransfer`)
    expect(first.statusCode).toBe(200)
    expect(first.json()).toMatchObject({ owingCents: 4500, mayConfirm: false, etransfer: { sent: { cents: 4500 } } })
    await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/etransfer`)
    expect(await t.db.selectFrom('etransfer_notice').selectAll().execute()).toHaveLength(1)
  })
  it('is seen and settled only by those who handle money', async () => {
    expect((await t.as('helper@example.com', 'GET', '/api/pay/etransfers')).statusCode).toBe(403)
    expect((await t.as('mum@example.com', 'GET', '/api/pay/etransfers')).statusCode).toBe(403)
    const list = (await t.as('treasurer@example.com', 'GET', '/api/pay/etransfers')).json()
    expect(list).toMatchObject([{ memberId: kim, name: 'Kim Tran', cents: 4500, reference: `Kim T #${kim}` }])
    expect((await t.as('mum@example.com', 'POST', `/api/pay/etransfers/${list[0].id}`, { received: true })).statusCode).toBe(403)
    // Not received: nothing is recorded, and the family may say so again.
    expect((await t.as('treasurer@example.com', 'POST', `/api/pay/etransfers/${list[0].id}`, { received: false })).statusCode).toBe(200)
    expect(await t.db.selectFrom('payment').selectAll().where('member_id', '=', kim).execute()).toHaveLength(0)
    expect((await t.as('mum@example.com', 'GET', `/api/members/${kim}/pay`)).json().etransfer.sent).toBeNull()
  })
  it('is recorded in the wallet when it arrived, and only once', async () => {
    const again = (await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/etransfer`)).json()
    const id = again.etransfer.sent.id
    expect((await t.as('treasurer@example.com', 'POST', `/api/pay/etransfers/${id}`, { received: true })).statusCode).toBe(200)
    expect((await t.as('treasurer@example.com', 'POST', `/api/pay/etransfers/${id}`, { received: true })).statusCode).toBe(409)
    const paid = await t.db.selectFrom('payment').select(['cents', 'method']).where('member_id', '=', kim).execute()
    expect(paid).toEqual([{ cents: 4500, method: 'etransfer' }])
    expect((await t.as('mum@example.com', 'GET', `/api/members/${kim}/pay`)).json()).toMatchObject({ owingCents: 0 })
    expect((await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/etransfer`)).statusCode).toBe(409)
    expect((await t.as('treasurer@example.com', 'GET', '/api/pay/etransfers')).json()).toEqual([])
  })
})
