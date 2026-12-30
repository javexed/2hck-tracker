// Reading a bank's CSV export. Banks differ: some name their columns, some do not; some give one signed
// amount, some a column each for money out and money in. Only the date, the description and the amount
// are kept: account numbers and balances in the file are not.
import { createHash } from 'node:crypto'

export interface BankLine { ref: string; onDay: string; description: string; kind: 'in' | 'out'; cents: number }

function cells(text: string): string[][] {
  const lines: string[][] = []
  let field = '', line: string[] = [], quoted = false
  const src = text.replace(/^\uFEFF/, '')
  const end = () => { line.push(field.trim()); field = ''; if (line.some((f) => f !== '')) lines.push(line); line = [] }
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!
    if (quoted) { if (c === '"' && src[i + 1] === '"') { field += '"'; i++ } else if (c === '"') quoted = false; else field += c }
    else if (c === '"') quoted = true
    else if (c === ',') { line.push(field.trim()); field = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; end() }
    else field += c
  }
  end()
  return lines
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const iso = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1990 && y < 2100 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null)
/** A date as banks write them. Two numbers that could be either way round are read month first, as Canadian banks' files are. */
export function bankDate(s: string): string | null {
  const t = s.trim()
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!)
  m = t.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!)
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (m) return +m[1]! > 12 ? iso(+m[3]!, +m[2]!, +m[1]!) : iso(+m[3]!, +m[1]!, +m[2]!)
  m = t.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/)
  if (m && MONTHS.includes(m[1]!.toLowerCase())) return iso(+m[3]!, MONTHS.indexOf(m[1]!.toLowerCase()) + 1, +m[2]!)
  m = t.match(/^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{4})$/)
  if (m && MONTHS.includes(m[2]!.toLowerCase())) return iso(+m[3]!, MONTHS.indexOf(m[2]!.toLowerCase()) + 1, +m[1]!)
  return null
}
/** An amount in cents, signed; null when the cell is not money. "(12.50)" and "12.50-" are negative. */
export function bankCents(s: string): number | null {
  const t = s.trim()
  if (!t) return null
  const negative = /^\(.*\)$/.test(t) || /^-/.test(t) || /-$/.test(t)
  const digits = t.replace(/[()$\s,+-]|CAD/gi, '')
  if (!/^\d+(\.\d{1,2})?$/.test(digits)) return null
  return Math.round(parseFloat(digits) * 100) * (negative ? -1 : 1)
}

export function readBank(text: string): { lines: BankLine[]; skipped: number } | { error: string } {
  const rows = cells(text)
  if (!rows.length) return { error: 'That file is empty.' }
  const width = Math.max(...rows.map((r) => r.length))
  const head = rows[0]!.map((c) => c.toLowerCase())
  const named = !rows[0]!.some((c) => bankDate(c)) && head.some((c) => /date/.test(c))
  const body = named ? rows.slice(1) : rows
  if (!body.length) return { error: 'That file has no transactions in it.' }
  let date = -1, out = -1, into = -1, amount = -1
  let about: number[] = []
  if (named) {
    date = head.findIndex((c) => /date/.test(c))
    out = head.findIndex((c) => /debit|withdraw|money out|paid out/.test(c))
    into = head.findIndex((c) => /credit|deposit|money in|paid in/.test(c))
    amount = head.findIndex((c) => /^amount|amount$|^cad\$?$|^cad /.test(c))
    about = head.map((c, i) => (/desc|memo|payee|details|transaction(?! date)|name/.test(c) && i !== date ? i : -1)).filter((i) => i >= 0)
  } else {
    // No names: the date is the first column that is one; money columns are those that are numbers in most rows.
    const most = (test: (c: string) => boolean, i: number) => body.filter((r) => test(r[i] ?? '')).length >= body.length * 0.6
    const cols = [...Array(width).keys()]
    date = cols.find((i) => most((c) => !!bankDate(c), i)) ?? -1
    const money = cols.filter((i) => i !== date && body.some((r) => bankCents(r[i] ?? '') !== null) && body.every((r) => !(r[i] ?? '') || bankCents(r[i] ?? '') !== null))
    about = cols.filter((i) => i !== date && !money.includes(i))
    // Date, description, out, in, balance: the last of three is the balance. Two: out and in. One: a signed amount.
    if (money.length >= 2) { out = money[0]!; into = money[1]! } else if (money.length === 1) amount = money[0]!
  }
  if (date < 0) return { error: 'No column of dates was found in that file.' }
  if (amount < 0 && (out < 0 || into < 0)) return { error: 'No column of amounts was found in that file.' }
  const lines: BankLine[] = []
  const seen = new Map<string, number>()
  let skipped = 0
  for (const r of body) {
    const onDay = bankDate(r[date] ?? '')
    let cents: number | null = null
    if (out >= 0 && into >= 0) {
      const o = bankCents(r[out] ?? ''), i = bankCents(r[into] ?? '')
      cents = i ? Math.abs(i) : o ? -Math.abs(o) : null
    } else cents = bankCents(r[amount] ?? '')
    if (!onDay || !cents) { skipped++; continue }
    const description = about.map((i) => r[i] ?? '').filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 200)
    // Two lines alike on one day (two coffees) are told apart by their order.
    const same = `${onDay}|${description}|${cents}`
    const n = (seen.get(same) ?? 0) + 1
    seen.set(same, n)
    lines.push({ ref: createHash('sha256').update(`${same}|${n}`).digest('hex').slice(0, 24), onDay, description, kind: cents > 0 ? 'in' : 'out', cents: Math.abs(cents) })
  }
  if (!lines.length) return { error: 'No transactions could be read from that file.' }
  return { lines, skipped }
}
