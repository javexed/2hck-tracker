// The books: entries, receipts, the budget, and the bank's file.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { bankCents, bankDate, readBank } from '../src/bank.js'
import { yearOf } from '../src/routes/books.js'

let t: Awaited<ReturnType<typeof setup>>
beforeAll(async () => {
  t = await setup('books')
  await t.person('treasurer@example.com', 'leader', ['basic', 'money'])
  // Every leader keeps the books. Handing in a receipt without keeping them is left to a commissioner or committee
  // member who is given the roster; they read the books too, so none of it is hidden from them.
  await t.person('scouter@example.com', 'leader', ['basic'])
  await t.person('helper@example.com', 'committee', ['basic'])
  await t.person('other@example.com', 'committee', ['basic'])
  await t.person('committee@example.com', 'committee')
  await t.person('parent@example.com', 'parent')
})
afterAll(async () => t?.close())
const entry = { onDay: '2026-10-03', kind: 'out', cents: 4250, category: 'Program supplies', description: 'Rope', eventId: null }
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)])

describe('reading a bank file', () => {
  it('reads dates and amounts as banks write them', () => {
    expect(['2026-10-03', '10/03/2026', '25/12/2026', 'Oct 3, 2026', '03-Oct-2026', '20261003', 'soon'].map(bankDate)).toEqual(['2026-10-03', '2026-10-03', '2026-12-25', '2026-10-03', '2026-10-03', '2026-10-03', null])
    expect(['12.50', '-12.50', '(12.50)', '$1,234.00', '12.50-', '', 'abc'].map(bankCents)).toEqual([1250, -1250, -1250, 123400, -1250, null, null])
    expect(yearOf('2026-08-31')).toBe('2025-2026')
    expect(yearOf('2026-09-01')).toBe('2026-2027')
  })
  it('reads a file with named columns and one signed amount', () => {
    const r = readBank('Account Type,Account Number,Transaction Date,Cheque Number,Description 1,Description 2,CAD$,USD$\nChequing,00000-0000000,10/3/2026,,E-TRANSFER,A PARENT,45.00,\nChequing,00000-0000000,10/5/2026,,OUTDOOR SHOP,,-42.50,\n')
    expect(r).toMatchObject({ skipped: 0, lines: [{ onDay: '2026-10-03', description: 'E-TRANSFER A PARENT', kind: 'in', cents: 4500 }, { onDay: '2026-10-05', description: 'OUTDOOR SHOP', kind: 'out', cents: 4250 }] })
    // The account number is not kept.
    expect(JSON.stringify(r)).not.toContain('00000')
  })
  it('reads a file with no names: date, description, out, in, balance', () => {
    const r = readBank('10/03/2026,E-TRANSFER RECEIVED,,45.00,1045.00\n10/05/2026,OUTDOOR SHOP,42.50,,1002.50\n10/05/2026,OUTDOOR SHOP,42.50,,960.00\n')
    if ('error' in r) throw new Error(r.error)
    expect(r.lines.map((l) => [l.onDay, l.kind, l.cents])).toEqual([['2026-10-03', 'in', 4500], ['2026-10-05', 'out', 4250], ['2026-10-05', 'out', 4250]])
    // Two lines alike on one day are two lines, and reading the file again gives the same marks.
    expect(r.lines[1]!.ref).not.toBe(r.lines[2]!.ref)
    expect((readBank('10/03/2026,E-TRANSFER RECEIVED,,45.00,1045.00\n10/05/2026,OUTDOOR SHOP,42.50,,1002.50\n') as typeof r).lines[1]!.ref).toBe(r.lines[1]!.ref)
    expect(readBank('hello,world\n')).toHaveProperty('error')
  })
})

describe('the books', () => {
  let id: number, claim: number
  it('are kept by those who handle money and read by the committee', async () => {
    expect((await t.as('parent@example.com', 'GET', '/api/books')).statusCode).toBe(403)
    expect((await t.as('committee@example.com', 'POST', '/api/books/entries', entry)).statusCode).toBe(403)
    const made = (await t.as('treasurer@example.com', 'POST', '/api/books/entries', entry)).json()
    id = made.id
    expect(made.books).toMatchObject({ year: '2026-2027', outCents: 4250, inCents: 0, may: { keep: true } })
    expect(made.books.entries[0]).toMatchObject({ description: 'Rope', settled: true, claimedBy: '' })
    await t.as('treasurer@example.com', 'POST', '/api/books/entries', { ...entry, kind: 'in', cents: 10000, category: 'Fundraising', description: 'Apple day' })
    const seen = (await t.as('committee@example.com', 'GET', '/api/books?year=2026-2027')).json()
    expect(seen).toMatchObject({ inCents: 10000, outCents: 4250, may: { keep: false } })
    expect((await t.as('committee@example.com', 'GET', '/api/books?year=2025-2026')).json().entries).toEqual([])
  })
  it('take a receipt from any Scouter for their own spending, seen only by them and the books', async () => {
    expect((await t.as('helper@example.com', 'POST', '/api/books/entries', { ...entry, kind: 'in' })).statusCode).toBe(403)
    const made = (await t.as('helper@example.com', 'POST', '/api/books/entries', { ...entry, cents: 1999, description: 'Marshmallows' })).json()
    claim = made.id
    expect(made.books.entries.filter((e: { mine: boolean }) => e.mine)).toMatchObject([{ id: claim, description: 'Marshmallows', settled: false, claimedBy: 'helper' }])
    expect(made.books).toMatchObject({ owedCents: 1999, may: { keep: false, claim: true } })
    expect((await t.as('other@example.com', 'GET', '/api/books?year=2026-2027')).json().entries.filter((e: { mine: boolean }) => e.mine)).toEqual([])
    expect((await t.as('other@example.com', 'PUT', `/api/books/entries/${claim}`, entry)).statusCode).toBe(404)
    // The receipt: a picture, kept as a file.
    const put = (who: string, data: Buffer, name: string) => t.as(who, 'PUT', `/api/books/entries/${claim}/receipt?name=${name}`, data, { 'content-type': 'application/octet-stream' })
    expect((await put('helper@example.com', Buffer.from('not a picture'), 'x.png')).statusCode).toBe(400)
    expect((await put('other@example.com', PNG, 'r.png')).statusCode).toBe(404)
    expect((await put('helper@example.com', PNG, 'r.png')).json().entries[0].receipt).toBe('r.png')
    expect((await t.as('parent@example.com', 'GET', `/api/books/entries/${claim}/receipt`)).statusCode).toBe(404)
    const got = await t.as('treasurer@example.com', 'GET', `/api/books/entries/${claim}/receipt`)
    expect(got.headers['content-type']).toBe('image/png')
    expect(got.rawPayload.equals(PNG)).toBe(true)
    // Paid back by the treasurer; after that the Scouter cannot change it.
    const books = (await t.as('treasurer@example.com', 'GET', '/api/books?year=2026-2027')).json()
    expect(books.owedCents).toBe(1999)
    expect((await t.as('helper@example.com', 'PUT', `/api/books/entries/${claim}`, { ...entry, cents: 1999, description: 'Marshmallows', settled: true })).json().entries[0].settled).toBe(false)
    expect((await t.as('treasurer@example.com', 'PUT', `/api/books/entries/${claim}`, { ...entry, cents: 1999, description: 'Marshmallows', settled: true })).json().owedCents).toBe(0)
    expect((await t.as('helper@example.com', 'DELETE', `/api/books/entries/${claim}`)).statusCode).toBe(404)
    // A leader keeps the books whatever is ticked.
    expect((await t.as('scouter@example.com', 'GET', '/api/books?year=2026-2027')).json()).toMatchObject({ outCents: 6249, may: { keep: true } })
  })
  it('set a budget beside what happened', async () => {
    expect((await t.as('committee@example.com', 'PUT', '/api/books/budget', { year: '2026-2027', lines: [] })).statusCode).toBe(403)
    const b = (await t.as('treasurer@example.com', 'PUT', '/api/books/budget', { year: '2026-2027', lines: [{ kind: 'out', category: 'Program supplies', cents: 20000 }, { kind: 'out', category: 'Camps', cents: 50000 }, { kind: 'in', category: 'Fundraising', cents: 30000 }] })).json()
    expect(b.categories).toEqual([
      { kind: 'in', category: 'Fundraising', budgetCents: 30000, actualCents: 10000 },
      { kind: 'out', category: 'Camps', budgetCents: 50000, actualCents: 0 },
      { kind: 'out', category: 'Program supplies', budgetCents: 20000, actualCents: 6249 },
    ])
  })
  it('bring in the bank\'s lines once, ticking what is already in the books', async () => {
    const csv = 'Date,Description,Amount\n2026-10-05,OUTDOOR SHOP 123,-42.50\n2026-10-06,E-TRANSFER A PARENT,45.00\n2026-10-07,MONTHLY FEE,-3.00\n'
    expect((await t.as('committee@example.com', 'POST', '/api/books/bank/preview', { csv })).statusCode).toBe(403)
    expect((await t.as('treasurer@example.com', 'POST', '/api/books/bank/preview', { csv: 'nothing here' })).statusCode).toBe(400)
    const p = (await t.as('treasurer@example.com', 'POST', '/api/books/bank/preview', { csv })).json()
    expect(p.lines.map((l: { status: string; matchId: number | null }) => [l.status, l.matchId])).toEqual([['match', id], ['new', null], ['new', null]])
    const lines = p.lines.map((l: { ref: string; onDay: string; description: string; kind: string; cents: number; matchId: number | null }, i: number) => ({ ref: l.ref, onDay: l.onDay, description: l.description, kind: l.kind, cents: l.cents, matchId: l.matchId, category: ['', 'Fees from families', 'Bank charges'][i] }))
    const done = (await t.as('treasurer@example.com', 'POST', '/api/books/bank/import', { lines })).json()
    expect(done).toMatchObject({ added: 2, matched: 1 })
    expect(done.books.entries.find((e: { id: number }) => e.id === id)).toMatchObject({ reconciled: true })
    // The same file again brings nothing in, and the next "MONTHLY FEE" is filed as the last one was.
    const again = (await t.as('treasurer@example.com', 'POST', '/api/books/bank/preview', { csv: `${csv}2026-11-07,MONTHLY FEE,-3.00\n` })).json()
    expect(again.lines.map((l: { status: string; category: string }) => [l.status, l.category])).toEqual([['known', ''], ['known', ''], ['known', ''], ['new', 'Bank charges']])
    expect((await t.as('treasurer@example.com', 'POST', '/api/books/bank/import', { lines })).json()).toMatchObject({ added: 0, matched: 0 })
  })
})
