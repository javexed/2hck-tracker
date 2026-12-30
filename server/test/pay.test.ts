// Paying a balance: a Square account and an e-transfer address for each section, set in IT setup; a family
// pays by card through a link Square makes, and the tracker asks Square whether it was paid.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { settleLinks } from '../src/pay.js'

let t: Awaited<ReturnType<typeof setup>>
let kim: number
const asked: { url: string; method: string; auth: string; body: unknown }[] = []
// The pretend Square: each link has its own order; an order in `paid` has been paid in full.
const paid = new Set<string>()
const charged = new Map<string, number>()
let made = 0
let dropFails = false
const square: typeof fetch = async (input, init) => {
  const url = String(input)
  asked.push({ url, method: init?.method ?? 'GET', auth: String((init?.headers as Record<string, string>).authorization), body: init?.body ? JSON.parse(String(init.body)) : null })
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (String((init?.headers as Record<string, string>).authorization) !== 'Bearer good-token') return json({ errors: [{ code: 'UNAUTHORIZED', detail: 'This request could not be authorized.' }] }, 401)
  if (url.endsWith('/v2/locations')) return json({ locations: [{ id: 'LOC1', name: 'Scouts', currency: 'CAD', status: 'ACTIVE' }] })
  if (url.endsWith('/v2/online-checkout/payment-links')) {
    made++
    charged.set(String(made), (asked.at(-1)!.body as { quick_pay: { price_money: { amount: number } } }).quick_pay.price_money.amount)
    return json({ payment_link: { id: `LINK${made}`, url: `https://square.link/u/abc${made}`, order_id: `ORDER${made}` } })
  }
  if (init?.method === 'DELETE' && /\/payment-links\/LINK\d+$/.test(url)) return dropFails ? json({ errors: [{ detail: 'try later' }] }, 500) : json({})
  const order = /\/v2\/orders\/ORDER(\d+)$/.exec(url)?.[1]
  if (order) return json({ order: paid.has(order) ? { state: 'COMPLETED', tenders: [{ id: `PAY${order}`, payment_id: `PAY${order}` }] } : { state: 'OPEN' } })
  const pay = /\/v2\/payments\/PAY(\d+)$/.exec(url)?.[1]
  if (pay) return json({ payment: { id: `PAY${pay}`, status: 'COMPLETED', total_money: { amount: charged.get(pay), currency: 'CAD' }, processing_fee: [{ amount_money: { amount: 160 } }], receipt_url: 'https://squareup.com/receipt/x' } })
  return json({ errors: [{ detail: 'not found' }] }, 404)
}
beforeAll(async () => {
  t = await setup('pay', { fetch: square })
  await t.person('it@example.com', 'leader', ['it'])
  await t.person('helper@example.com', 'leader')
  // The account in these tests is a sandbox one, whose card button only those trying the tracker out are shown.
  await t.person('mum@example.com', 'parent', ['tester'])
  await t.person('dad@example.com', 'parent')
  kim = (await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'Tran', kind: 'youth', role: 'scout' } as never).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
  const camp = await t.db.insertInto('event').values({ title: 'Camp', starts_at: new Date(Date.now() + 86400000), cost_youth_cents: 4500, sections: [3] } as never).returning('id').executeTakeFirstOrThrow()
  await t.db.insertInto('event_signup').values({ event_id: camp.id, member_id: kim, answer: 'yes', st_section: null, st_status: null }).execute()
})
afterAll(async () => t?.close())

const account = (over: object = {}) => ({ square: { on: true, env: 'sandbox', token: 'good-token', location: 'LOC1', ...over }, etransfer: { email: 'Treasurer@Example.com', note: 'Auto-deposit is on.' } })
describe('payment accounts', () => {
  it('are kept by IT, one a section, and never give the token back', async () => {
    expect((await t.as('helper@example.com', 'GET', '/api/it/payments')).statusCode).toBe(403)
    const list = (await t.as('it@example.com', 'GET', '/api/it/payments')).json()
    expect(list.map((a: { section: string }) => a.section)).toEqual(['Beavers', 'Cubs', 'Scouts', 'Venturers', 'Rovers', 'Group'])
    expect((await t.as('it@example.com', 'PUT', '/api/it/payments/3', account({ token: '', location: '' }))).statusCode).toBe(400)
    const check = (await t.as('it@example.com', 'POST', '/api/it/payments/3/check', { env: 'sandbox', token: 'bad' })).json()
    expect([check.ok, check.message]).toEqual([false, 'Square: This request could not be authorized.'])
    expect((await t.as('it@example.com', 'POST', '/api/it/payments/3/check', { env: 'sandbox', token: 'good-token' })).json().locations).toEqual([{ id: 'LOC1', name: 'Scouts', currency: 'CAD', status: 'ACTIVE' }])
    const saved = await t.as('it@example.com', 'PUT', '/api/it/payments/3', account())
    expect(saved.body).not.toContain('good-token')
    expect(saved.json()[2]).toEqual({ sectionId: 3, section: 'Scouts', square: { on: true, env: 'sandbox', hasToken: true, location: 'LOC1', feePercent: 2.8, feeCents: 30 }, etransfer: { email: 'treasurer@example.com', note: 'Auto-deposit is on.' } })
    expect(saved.json()[1].square.on).toBe(false)
    // Kept sealed, and kept when the form is saved again with the token left empty.
    expect((await t.db.selectFrom('payment_account').select('square_token').executeTakeFirstOrThrow()).square_token!.toString('latin1')).not.toContain('good-token')
    expect((await t.as('it@example.com', 'PUT', '/api/it/payments/3', account({ token: '' }))).json()[2].square.hasToken).toBe(true)
  })
  it('a family sees how to pay its own youth\'s balance, and starts a card payment once', async () => {
    expect((await t.as('dad@example.com', 'GET', `/api/members/${kim}/pay`)).statusCode).toBe(404)
    const ways = (await t.as('mum@example.com', 'GET', `/api/members/${kim}/pay`)).json()
    expect((await t.as('helper@example.com', 'GET', `/api/members/${kim}/pay`)).json().card).toBe(false)
    expect((await t.as('helper@example.com', 'POST', `/api/members/${kim}/pay/card`)).statusCode).toBe(409)
    expect(ways).toEqual({ owingCents: 4500, cardCents: 4660, card: true, waiting: null, etransfer: { email: 'treasurer@example.com', note: 'Auto-deposit is on.', reference: `Kim T #${kim}`, sent: null }, mayConfirm: false })
    asked.length = 0
    const first = await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/card`)
    expect(first.json()).toEqual({ url: 'https://square.link/u/abc1' })
    const sent = asked.find((a) => a.url.endsWith('/payment-links'))!
    expect(sent.url).toBe('https://connect.squareupsandbox.com/v2/online-checkout/payment-links')
    expect(sent.body).toMatchObject({ quick_pay: { name: 'Scouting fees: Kim T', price_money: { amount: 4660, currency: 'CAD' }, location_id: 'LOC1' } })
    // A second tap uses the same link.
    await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/card`)
    expect(asked.filter((a) => a.url.endsWith('/payment-links')).length).toBe(1)
    // Without covering the fee the card is charged just what is owing, on a new link; ticked again, the fee is back.
    await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/card`, { coverFee: false })
    expect(asked.filter((a) => a.url.endsWith('/payment-links')).at(-1)!.body).toMatchObject({ quick_pay: { price_money: { amount: 4500 } } })
    await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/card`, { coverFee: true })
    expect(asked.filter((a) => a.url.endsWith('/payment-links')).map((a) => (a.body as { quick_pay: { price_money: { amount: number } } }).quick_pay.price_money.amount)).toEqual([4660, 4500, 4660])
    expect((await t.db.selectFrom('payment_link').select('id').where('status', '=', 'open').execute()).length).toBe(1)
  })
  it('records the payment in the wallet once Square says it was made, and only once', async () => {
    expect(await settleLinks(t.db, t.seal, square)).toBe(0)
    // The replaced links were taken away at Square and are not looked at again; the last one is paid.
    expect(asked.filter((a) => a.method === 'DELETE').length).toBe(2)
    paid.add('3')
    expect(await settleLinks(t.db, t.seal, square)).toBe(1)
    expect(await settleLinks(t.db, t.seal, square)).toBe(0)
    const rows = await t.db.selectFrom('payment').select(['cents', 'method', 'notes', 'recorded_by']).where('member_id', '=', kim).execute()
    // The wallet gets what was owing; the card fee the family paid on top is noted.
    expect(rows).toEqual([{ cents: 4500, method: 'card', notes: 'Square sandbox, a pretend payment: $46.60 charged, of which $1.60 card fee', recorded_by: 'Square' }])
    expect((await t.as('mum@example.com', 'GET', `/api/members/${kim}/pay`)).json()).toMatchObject({ owingCents: 0, waiting: null })
    expect((await t.as('mum@example.com', 'POST', `/api/members/${kim}/pay/card`)).statusCode).toBe(409)
  })
  it('still records a payment made on a link that was replaced, when Square could not take it away', async () => {
    const lee = (await t.db.insertInto('member').values({ first_name: 'Lee', last_name: 'Tran', kind: 'youth', role: 'scout' } as never).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('member_viewer').values({ member_id: lee, email: 'mum@example.com' }).execute()
    const camp = await t.db.selectFrom('event').select('id').where('title', '=', 'Camp').executeTakeFirstOrThrow()
    await t.db.insertInto('event_signup').values({ event_id: camp.id, member_id: lee, answer: 'yes', st_section: null, st_status: null }).execute()
    dropFails = true
    await t.as('mum@example.com', 'POST', `/api/members/${lee}/pay/card`) // link 4, its page left open
    await t.as('mum@example.com', 'POST', `/api/members/${lee}/pay/card`, { coverFee: false }) // link 5 replaces it
    paid.add('4')
    expect(await settleLinks(t.db, t.seal, square)).toBe(1)
    expect(await t.db.selectFrom('payment').select(['cents', 'method']).where('member_id', '=', lee).execute()).toEqual([{ cents: 4500, method: 'card' }])
    expect((await t.as('mum@example.com', 'GET', `/api/members/${lee}/pay`)).json().owingCents).toBe(0)
  })
})
