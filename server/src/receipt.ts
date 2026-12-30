// Picking the total, the date and the shop out of the lines of text read from a photo of a receipt.
// These are suggestions for the person to check: where nothing is clear, nothing is suggested.
import { bankDate } from './bank.js'

export interface ReadLine { text: string; x: number; y: number; h: number; score: number }
export interface ReceiptGuess { cents: number | null; onDay: string | null; vendor: string }

const AMOUNT = /(?<![\d.,])[$S]?(\d{1,3}(?:,\d{3})+[.]\d{2}|\d{1,5}[.,]\d{2})(?!\d)/g
/** The amounts of money written in a piece of text, in cents. */
function amounts(text: string): number[] {
  const found: number[] = []
  // Dates and times are not money: "12.18.2026", "14:32".
  if (/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(text)) return found
  for (const m of text.matchAll(AMOUNT)) {
    const digits = m[1]!.includes(',') && m[1]!.includes('.') ? m[1]!.replace(/,/g, '') : m[1]!.replace(',', '.')
    found.push(Math.round(parseFloat(digits) * 100))
  }
  return found
}

const TOTAL = /\btotal\b|amount due|balance due|total due|montant|grand total/i
const NOT_TOTAL = /sub\s*-?\s*total|sous|tax|hst|gst|pst|qst|tvq|tps|saving|discount|items?\b|points/i
const PAID = /tender|cash|change|rendu|comptant|visa|master|debit|interac|amex|card|approved|auth/i

function dateIn(text: string, today: string): string | null {
  const tries: string[] = []
  for (const m of text.matchAll(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}[- ][A-Za-z]{3,9}[- ]\d{4}/g)) tries.push(m[0])
  // Two-digit years: "12/18/26", and "26/12/18" as some tills print it.
  for (const m of text.matchAll(/(?<!\d)(\d{2})[-/.](\d{2})[-/.](\d{2})(?!\d)/g)) tries.push(`${m[1]}/${m[2]}/20${m[3]}`, `20${m[1]}-${m[2]}-${m[3]}`)
  const oldest = `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`
  for (const t of tries) {
    const d = bankDate(t.replace(/([A-Za-z]{3})[A-Za-z]*/, '$1'))
    // A receipt is from the last while, and never from a day to come.
    if (d && d <= today && d >= oldest) return d
  }
  return null
}

export function pickReceipt(lines: ReadLine[], today: string): ReceiptGuess {
  const good = lines.filter((l) => l.score >= 0.5 && l.text.trim())
  // The words that belong with an amount: on its own line, or the nearest text to its left at about the same height
  // (a photo is rarely straight, so "TOTAL" and its amount come back as two lines a little apart).
  const label = (line: ReadLine) => {
    const own = line.text.replace(AMOUNT, ' ').trim()
    if (/[A-Za-z]{3}/.test(own)) return own
    const beside = good.filter((o) => o !== line && o.x < line.x && Math.abs(o.y - line.y) <= Math.max(line.h, o.h) * 0.8 && !amounts(o.text).length)
      .sort((a, b) => Math.abs(a.y - line.y) - Math.abs(b.y - line.y))[0]
    return beside?.text ?? ''
  }
  const money = good.flatMap((l) => amounts(l.text).map((cents) => ({ cents, label: label(l) }))).filter((m) => m.cents > 0)
  const totals = money.filter((m) => TOTAL.test(m.label) && !NOT_TOTAL.test(m.label) && !PAID.test(m.label))
  // With a line that says "total": the largest of those. Without one: the largest amount that is not what was handed over.
  const from = totals.length ? totals : money.filter((m) => !PAID.test(m.label) && !NOT_TOTAL.test(m.label))
  const cents = from.length ? Math.max(...from.map((m) => m.cents)) : null

  let onDay: string | null = null
  for (const l of good) { onDay = dateIn(l.text, today); if (onDay) break }

  // The shop: the first line of words near the top that is not an address, a number or a greeting.
  const vendor = good.slice(0, 6).find((l) => /[A-Za-z]{3}/.test(l.text) && !/\d{3}/.test(l.text) && !/welcome|receipt|invoice|thank|bienvenue|merci/i.test(l.text) && !amounts(l.text).length)?.text.replace(/\s+/g, ' ').trim().slice(0, 80) ?? ''
  return { cents, onDay, vendor }
}
