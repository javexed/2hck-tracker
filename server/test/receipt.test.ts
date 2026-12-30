// Reading a receipt: picking the total, date and shop from the lines of text, and the route and switch around it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { pickReceipt, type ReadLine } from '../src/receipt.js'

// What the reader gave for a made-up receipt photographed at a tilt.
const TILTED: ReadLine[] = [{"text": "MAPLE OUTDOOR SUPPLY", "x": 107, "y": 92, "h": 58, "score": 0.996}, {"text": "123 Example St, Toronto", "x": 105, "y": 144, "h": 64, "score": 0.994}, {"text": "2026-12-18", "x": 101, "y": 226, "h": 45, "score": 1.0}, {"text": "14:32", "x": 342, "y": 237, "h": 44, "score": 0.996}, {"text": "Rope 10m", "x": 93, "y": 326, "h": 49, "score": 0.997}, {"text": "18.99", "x": 482, "y": 344, "h": 45, "score": 0.952}, {"text": "Tarp", "x": 87, "y": 374, "h": 51, "score": 1.0}, {"text": "24.50", "x": 477, "y": 394, "h": 43, "score": 1.0}, {"text": "Marshmallows", "x": 89, "y": 428, "h": 49, "score": 0.999}, {"text": "5.49", "x": 494, "y": 444, "h": 44, "score": 1.0}, {"text": "SUBTOTAL", "x": 85, "y": 516, "h": 47, "score": 0.999}, {"text": "48.98", "x": 470, "y": 533, "h": 44, "score": 1.0}, {"text": "HST 13%", "x": 81, "y": 564, "h": 44, "score": 0.969}, {"text": "6.37", "x": 487, "y": 584, "h": 45, "score": 1.0}, {"text": "TOTAL", "x": 78, "y": 623, "h": 46, "score": 0.998}, {"text": "$55.35", "x": 444, "y": 643, "h": 48, "score": 1.0}, {"text": "VISA", "x": 74, "y": 712, "h": 41, "score": 0.996}, {"text": "************1234", "x": 164, "y": 721, "h": 58, "score": 0.998}, {"text": "CASH TENDERED", "x": 73, "y": 768, "h": 48, "score": 0.998}, {"text": "60.00", "x": 457, "y": 784, "h": 44, "score": 0.998}, {"text": "CHANGE", "x": 68, "y": 813, "h": 46, "score": 0.997}, {"text": "4.65", "x": 475, "y": 834, "h": 43, "score": 1.0}]
const rows = (...texts: string[]): ReadLine[] => texts.map((text, i) => ({ text, x: 10, y: 40 * (i + 1), h: 30, score: 0.95 }))

describe('picking from a receipt', () => {
  it('finds the total, not the subtotal, the tax, the cash handed over or the change', () => {
    expect(pickReceipt(TILTED, '2026-12-29')).toEqual({ cents: 5535, onDay: '2026-12-18', vendor: 'MAPLE OUTDOOR SUPPLY' })
  })
  it('reads amounts and their words on one line, with a comma for cents, and a date written out', () => {
    expect(pickReceipt(rows('Welcome!', 'Chez Exemple', '18 Dec 2026 09:12', 'Pain 4,50', 'TOTAL TAX 0,59', 'Total 5,09', 'Debit 5,09'), '2026-12-29')).toEqual({ cents: 509, onDay: '2026-12-18', vendor: 'Chez Exemple' })
  })
  it('takes the largest amount when no line says total, and reads a two-digit year', () => {
    expect(pickReceipt(rows('CORNER STORE', '12/18/26', 'Ice 3.99', 'Wood 12.00', 'Cash 20.00'), '2026-12-29')).toMatchObject({ cents: 1200, onDay: '2026-12-18' })
  })
  it('suggests nothing it cannot see: no amount, a day to come, lines read badly', () => {
    expect(pickReceipt(rows('Some shop', 'Best before 2027-06-01'), '2026-12-29')).toEqual({ cents: null, onDay: null, vendor: 'Some shop' })
    expect(pickReceipt([{ text: 'TOTAL 9.99', x: 1, y: 1, h: 20, score: 0.2 }], '2026-12-29')).toEqual({ cents: null, onDay: null, vendor: '' })
    expect(pickReceipt([], '2026-12-29')).toEqual({ cents: null, onDay: null, vendor: '' })
  })
})

describe('reading a receipt photo', () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)])
  const sent: string[] = []
  const reader = (async (url: string | URL | Request) => { sent.push(String(url)); return new Response(JSON.stringify({ lines: TILTED }), { status: 200 }) }) as typeof fetch
  let t: Awaited<ReturnType<typeof setup>>, off: Awaited<ReturnType<typeof setup>>
  beforeAll(async () => {
    t = await setup('receipt', { ocrUrl: 'http://ocr.test:8000', fetch: reader })
    off = await setup('receipt_none')
    for (const s of [t, off]) { await s.person('it@example.com', 'leader', ['basic', 'it']); await s.person('helper@example.com', 'leader', ['basic']); await s.person('parent@example.com', 'parent') }
  })
  afterAll(async () => { await t?.close(); await off?.close() })
  const read = (s: typeof t, who: string, data = JPEG) => s.as(who, 'POST', '/api/books/receipt/read', data, { 'content-type': 'application/octet-stream' })
  const nothing = { cents: null, onDay: null, vendor: '' }

  it('is off until IT turns it on, and only IT can', async () => {
    expect((await t.as('it@example.com', 'GET', '/api/it/receipts')).json()).toEqual({ available: true, on: false })
    expect((await t.as('helper@example.com', 'GET', '/api/books')).json().may.read).toBe(false)
    expect((await read(t, 'helper@example.com')).json()).toEqual(nothing)
    expect(sent).toEqual([])
    expect((await t.as('helper@example.com', 'PUT', '/api/it/receipts', { on: true })).statusCode).toBe(403)
    expect((await t.as('it@example.com', 'PUT', '/api/it/receipts', { on: true })).json()).toEqual({ available: true, on: true })
    expect((await t.as('helper@example.com', 'GET', '/api/books')).json().may.read).toBe(true)
  })
  it('gives what was read to any Scouter, and sends the picture only to the reader', async () => {
    expect((await read(t, 'parent@example.com')).statusCode).toBe(403)
    expect((await read(t, 'helper@example.com')).json()).toEqual({ cents: 5535, onDay: expect.any(String), vendor: 'MAPLE OUTDOOR SUPPLY' })
    expect(sent).toEqual(['http://ocr.test:8000/read'])
    // A PDF is not read.
    expect((await read(t, 'helper@example.com', Buffer.from('%PDF-1.4 something'))).json()).toEqual(nothing)
    expect(sent.length).toBe(1)
  })
  it('does nothing where the reader is not installed, whatever the switch says', async () => {
    expect((await off.as('it@example.com', 'PUT', '/api/it/receipts', { on: true })).json()).toEqual({ available: false, on: false })
    expect((await read(off, 'helper@example.com')).json()).toEqual(nothing)
  })
})
