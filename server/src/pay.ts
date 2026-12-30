// Card payments through Square, one account a section. The tracker never sees a card: it asks Square for a
// payment link, sends the payer there, and then asks Square now and then whether the link's order was paid.
// Asking (not being told) means nothing on the tracker has to be open to the internet without a sign-in.
import { randomUUID } from 'node:crypto'
import { sql, type Kysely } from 'kysely'
import type { Database } from './db.js'
import type { Sealer } from './crypto.js'

type Fetch = typeof fetch
const VERSION = '2026-12-16'
const HOST = { production: 'https://connect.squareup.com', sandbox: 'https://connect.squareupsandbox.com' } as const
export type SquareEnv = keyof typeof HOST
export interface SquareAccount { env: SquareEnv; token: string; location: string }

async function call<T>(f: Fetch, a: Pick<SquareAccount, 'env' | 'token'>, method: string, path: string, body?: unknown): Promise<T> {
  const res = await f(`${HOST[a.env]}${path}`, {
    method, headers: { authorization: `Bearer ${a.token}`, 'square-version': VERSION, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  })
  const json = (await res.json().catch(() => ({}))) as { errors?: { detail?: string; code?: string }[] }
  if (!res.ok) throw new Error(`Square: ${json.errors?.[0]?.detail ?? json.errors?.[0]?.code ?? `answered ${res.status}`}`)
  return json as T
}

export interface SquareLocation { id: string; name: string; currency: string; status: string }
export const locations = async (f: Fetch, a: Pick<SquareAccount, 'env' | 'token'>) =>
  ((await call<{ locations?: { id: string; name?: string; currency?: string; status?: string }[] }>(f, a, 'GET', '/v2/locations')).locations ?? [])
    .map((l) => ({ id: l.id, name: l.name ?? l.id, currency: l.currency ?? '', status: l.status ?? '' }))

export async function makeLink(f: Fetch, a: SquareAccount, what: { name: string; cents: number; note: string; email?: string }) {
  const out = await call<{ payment_link: { id: string; url: string; order_id: string } }>(f, a, 'POST', '/v2/online-checkout/payment-links', {
    idempotency_key: randomUUID(),
    quick_pay: { name: what.name.slice(0, 250), price_money: { amount: what.cents, currency: 'CAD' }, location_id: a.location },
    payment_note: what.note.slice(0, 500),
    ...(what.email ? { pre_populated_data: { buyer_email: what.email } } : {}),
  })
  return { linkId: out.payment_link.id, url: out.payment_link.url, orderId: out.payment_link.order_id }
}

/** Takes a link away at Square, so its page can no longer be paid. */
export const dropLink = (f: Fetch, a: SquareAccount, linkId: string) => call<unknown>(f, a, 'DELETE', `/v2/online-checkout/payment-links/${encodeURIComponent(linkId)}`)

interface Order { state?: string; tenders?: { id?: string; payment_id?: string }[] }
interface Payment { id: string; status?: string; total_money?: { amount?: number }; amount_money?: { amount?: number }; processing_fee?: { amount_money?: { amount?: number } }[]; receipt_url?: string }
/** Whether the link's order has been paid: the completed payment, 'cancelled', or null while it waits. */
export async function paidFor(f: Fetch, a: SquareAccount, orderId: string): Promise<{ cents: number; feeCents: number; receipt: string; paymentId: string } | 'cancelled' | null> {
  const { order } = await call<{ order?: Order }>(f, a, 'GET', `/v2/orders/${encodeURIComponent(orderId)}`)
  if (order?.state === 'CANCELED') return 'cancelled'
  for (const t of order?.tenders ?? []) {
    const id = t.payment_id ?? t.id
    if (!id) continue
    const { payment } = await call<{ payment?: Payment }>(f, a, 'GET', `/v2/payments/${encodeURIComponent(id)}`)
    if (payment?.status === 'COMPLETED') {
      return { cents: payment.total_money?.amount ?? payment.amount_money?.amount ?? 0, feeCents: (payment.processing_fee ?? []).reduce((n, x) => n + (x.amount_money?.amount ?? 0), 0), receipt: payment.receipt_url ?? '', paymentId: payment.id }
    }
  }
  return null
}

/** The section's Square account when it is switched on and complete. */
export async function squareFor(db: Kysely<Database>, sealer: Sealer, section: number): Promise<SquareAccount | null> {
  const a = await db.selectFrom('payment_account').selectAll().where('section_id', '=', section).executeTakeFirst()
  if (!a?.square_on || !a.square_token || !a.square_location) return null
  return { env: a.square_env, token: sealer.open<string>(a.square_token), location: a.square_location }
}

/**
 * Run every minute: looks at the links of the last month, those least recently looked at first; a paid one becomes a
 * payment in the member's wallet. One that was replaced by a newer link is looked at as well: its page may have been
 * left open and paid, and that money has to show in the wallet too.
 */
export async function settleLinks(db: Kysely<Database>, sealer: Sealer, f: Fetch = fetch): Promise<number> {
  const open = await db.selectFrom('payment_link').selectAll().where('status', 'in', ['open', 'cancelled']).where('gone', '=', false).where('created_at', '>', new Date(Date.now() - 30 * 86400000)).orderBy(sql`checked_at nulls first`).orderBy('id').limit(50).execute()
  let settled = 0
  for (const link of open) {
    const account = await squareFor(db, sealer, link.section_id)
    if (!account) continue
    let result: Awaited<ReturnType<typeof paidFor>>
    try { result = await paidFor(f, account, link.square_order_id) } catch (e) {
      console.error(`payment link ${link.id}: ${e instanceof Error ? e.message : e}`)
      await db.updateTable('payment_link').set({ checked_at: new Date() }).where('id', '=', link.id).execute()
      continue
    }
    if (!result) { await db.updateTable('payment_link').set({ checked_at: new Date() }).where('id', '=', link.id).execute(); continue }
    if (result === 'cancelled') { await db.updateTable('payment_link').set({ status: 'cancelled', gone: true, checked_at: new Date() }).where('id', '=', link.id).execute(); continue }
    const paid = result
    await db.transaction().execute(async (tx) => {
      // Once only, whatever runs beside this.
      const mine = await tx.updateTable('payment_link').set({ status: 'paid', fee_cents: paid.feeCents, checked_at: new Date() }).where('id', '=', link.id).where('status', 'in', ['open', 'cancelled']).returning('id').executeTakeFirst()
      if (!mine) return
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
      const p = await tx.insertInto('payment').values({ member_id: link.member_id, event_id: null, cents: link.cents, method: 'card', on_day: day, notes: `${account.env === 'sandbox' ? 'Square sandbox, a pretend payment' : 'Square'}${paid.cents > link.cents ? `: $${(paid.cents / 100).toFixed(2)} charged, of which $${((paid.cents - link.cents) / 100).toFixed(2)} card fee` : paid.feeCents ? `, fee $${(paid.feeCents / 100).toFixed(2)}` : ''}`, recorded_by: 'Square', recorded_by_person: null, st_transaction_id: null }).returning('id').executeTakeFirstOrThrow()
      await tx.updateTable('payment_link').set({ payment_id: p.id }).where('id', '=', link.id).execute()
      await tx.insertInto('audit').values({ person_id: null, action: 'card payment recorded', detail: JSON.stringify({ link: link.id, member: link.member_id, cents: link.cents, charged: paid.cents, fee: paid.feeCents, square: paid.paymentId }) }).execute()
      settled++
    })
  }
  return settled
}
