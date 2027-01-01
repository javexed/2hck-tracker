// Fees: what each member owes for events and what has been paid, recorded
// by hand by leaders with "money". A family sees its own youth's.
//
// A member owes for an event that is not cancelled and has a price for them
// (their own price if set, else the leader or youth price) when they said
// yes or came, plus the guest price for each guest they signed up. Payments count wherever they were recorded.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { Balance, EventFees, Fundraiser, FundraiserInput, MemberFees, METHOD_LABELS, PaymentInput, PriceInput, Problem, staff, type Me } from 'shared'
import type { Database } from '../db.js'
import { audit, has, inSection, membersWithin, ownMemberIds, sectionOf } from '../rules.js'

export const handlesMoney = (me: Me) => staff(me.role) && has(me, 'money')

interface Charge { eventId: number; memberId: number; owed: number }

/** What is owed, per event and member, for the given members or events (or all). */
export async function charges(db: Kysely<Database>, filter: { memberIds?: number[]; eventIds?: number[] }): Promise<Charge[]> {
  if (filter.memberIds?.length === 0 || filter.eventIds?.length === 0) return []
  let q = db.selectFrom('event').innerJoin('member', (j) => j.onTrue())
    .leftJoin('event_signup', (j) => j.onRef('event_signup.event_id', '=', 'event.id').onRef('event_signup.member_id', '=', 'member.id'))
    .leftJoin('event_attendance', (j) => j.onRef('event_attendance.event_id', '=', 'event.id').onRef('event_attendance.member_id', '=', 'member.id'))
    .leftJoin('event_cost_override', (j) => j.onRef('event_cost_override.event_id', '=', 'event.id').onRef('event_cost_override.member_id', '=', 'member.id'))
    // A section that pays differently for an event it shares.
    .leftJoin('event_section_cost', (j) => j.onRef('event_section_cost.event_id', '=', 'event.id').onRef('event_section_cost.section_id', '=', 'member.section_id'))
    .select(['event_section_cost.youth_cents as sectionYouth', 'event_section_cost.leader_cents as sectionLeader', 'event.id as eventId', 'member.id as memberId', 'member.kind', 'event.cost_youth_cents', 'event.cost_leader_cents', 'event.cost_guest_cents', 'event_signup.guests', 'event_cost_override.cents as price'])
    .where('event.status', '<>', 'cancelled')
    .where((eb) => eb.or([eb('event_signup.answer', '=', 'yes'), eb('event_attendance.member_id', 'is not', null)]))
    .where((eb) => eb.or([eb('event.cost_youth_cents', '>', 0), eb('event.cost_leader_cents', '>', 0), eb('event_cost_override.cents', 'is not', null), eb('event_section_cost.event_id', 'is not', null)]))
  if (filter.memberIds) q = q.where('member.id', 'in', filter.memberIds)
  if (filter.eventIds) q = q.where('event.id', 'in', filter.eventIds)
  return (await q.execute())
    .map((r) => ({ eventId: r.eventId, memberId: r.memberId, owed: (r.price ?? (r.kind === 'youth' ? (r.sectionYouth ?? r.cost_youth_cents) : (r.sectionLeader ?? r.cost_leader_cents))) + (r.guests ?? 0) * r.cost_guest_cents }))
    .filter((c) => c.owed > 0)
}

async function payments(db: Kysely<Database>, filter: { memberIds?: number[]; eventIds?: number[] }) {
  if (filter.memberIds?.length === 0 || filter.eventIds?.length === 0) return []
  let q = db.selectFrom('payment').leftJoin('event', 'event.id', 'payment.event_id')
    .select(['payment.id', 'payment.member_id', 'payment.event_id', 'event.title', 'payment.cents', 'payment.method', 'payment.deposit', 'payment.on_day', 'payment.notes', 'payment.recorded_by'])
    .orderBy('payment.on_day', 'desc').orderBy('payment.id', 'desc')
  if (filter.memberIds) q = q.where('payment.member_id', 'in', filter.memberIds)
  if (filter.eventIds) q = q.where('payment.event_id', 'in', filter.eventIds)
  return (await q.execute()).map((p) => ({
    id: p.id, memberId: p.member_id, eventId: p.event_id, eventTitle: p.title ?? null, cents: p.cents, method: p.method, deposit: p.deposit,
    onDay: p.on_day, notes: p.notes, recordedBy: p.recorded_by,
  }))
}

const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
interface Line { day: string; cents: number; label: string; eventId: number | null; paymentId: number | null }
/** Costs and money in, in date order (money in first on a shared day), with the running wallet balance. */
function statement(costs: Line[], paid: Line[]) {
  let wallet = 0
  return [...paid, ...costs].sort((a, b) => a.day.localeCompare(b.day) || b.cents - a.cents).map((l) => ({ ...l, walletCents: (wallet += l.cents) }))
}

export function feeRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const mayView = async (me: Me, memberId: number) => handlesMoney(me) || (await ownMemberIds(db, me)).has(memberId)

    app.get('/api/members/:id/fees', { schema: { params: Id, response: { 200: MemberFees, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const id = req.params.id
      if (!(await mayView(me, id))) return reply.code(404).send({ error: 'no such member' })
      const owed = await charges(db, { memberIds: [id] })
      const paid = await payments(db, { memberIds: [id] })
      const eventIds = [...new Set([...owed.map((c) => c.eventId), ...paid.flatMap((p) => (p.eventId ? [p.eventId] : []))])]
      const events = eventIds.length ? await db.selectFrom('event').select(['id', 'title', 'starts_at']).where('id', 'in', eventIds).orderBy('starts_at', 'desc').execute() : []
      const owedCents = owed.reduce((n, c) => n + c.owed, 0)
      const paidCents = paid.reduce((n, p) => n + p.cents, 0)
      return {
        balanceCents: owedCents - paidCents,
        events: events.map((e) => ({
          eventId: e.id, title: e.title, startsAt: e.starts_at.toISOString(),
          owedCents: owed.filter((c) => c.eventId === e.id).reduce((n, c) => n + c.owed, 0),
          paidCents: paid.filter((p) => p.eventId === e.id).reduce((n, p) => n + p.cents, 0),
        })),
        payments: paid,
        statement: statement(
          owed.map((c) => { const e = events.find((x) => x.id === c.eventId)!; return { day: dayOf(e.starts_at), cents: -c.owed, label: e.title, eventId: e.id, paymentId: null } }),
          paid.map((p) => ({ day: p.onDay, cents: p.cents, label: [p.cents < 0 ? 'Refund' : p.deposit ? 'Deposit' : 'Payment', METHOD_LABELS[p.method], p.eventTitle, p.notes].filter(Boolean).join(' · '), eventId: p.eventId, paymentId: p.id })),
        ),
        may: { record: handlesMoney(me) },
      }
    })

    app.get('/api/events/:id/fees', { schema: { params: Id, response: { 200: EventFees, 403: Problem } } }, async (req, reply) => {
      if (!handlesMoney(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      const id = req.params.id
      const owed = await charges(db, { eventIds: [id] })
      const paid = await payments(db, { eventIds: [id] })
      const prices = await db.selectFrom('event_cost_override').select(['member_id', 'cents']).where('event_id', '=', id).execute()
      const memberIds = [...new Set([...owed.map((c) => c.memberId), ...paid.map((p) => p.memberId), ...prices.map((p) => p.member_id)])]
      const members = memberIds.length
        ? await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind']).where('id', 'in', memberIds).orderBy('kind', 'desc').orderBy('last_name').orderBy('first_name').execute()
        : []
      return {
        people: members.map((m) => ({
          memberId: m.id, firstName: m.first_name, lastName: m.last_name, kind: m.kind,
          owedCents: owed.find((c) => c.memberId === m.id)?.owed ?? 0,
          paidCents: paid.filter((p) => p.memberId === m.id).reduce((n, p) => n + p.cents, 0),
          priceCents: prices.find((p) => p.member_id === m.id)?.cents ?? null,
        })),
        payments: paid,
      }
    })

    // Everyone with money owed or in credit.
    app.get('/api/fees', { schema: { response: { 200: Type.Array(Balance), 403: Problem } } }, async (req, reply) => {
      if (!handlesMoney(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      const owed = await charges(db, {})
      const paid = await db.selectFrom('payment').select(['member_id', (eb) => eb.fn.sum<string>('cents').as('cents')]).groupBy('member_id').execute()
      const totals = new Map<number, { owed: number; paid: number }>()
      for (const c of owed) totals.set(c.memberId, { owed: (totals.get(c.memberId)?.owed ?? 0) + c.owed, paid: 0 })
      for (const p of paid) totals.set(p.member_id, { owed: totals.get(p.member_id)?.owed ?? 0, paid: Number(p.cents) })
      const ids = [...totals].filter(([, t]) => t.owed !== t.paid).map(([id]) => id)
      if (!ids.length) return []
      const members = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind', 'status']).where('id', 'in', ids).where(inSection(db, sectionOf(req.me!))).orderBy('last_name').orderBy('first_name').execute()
      return members.map((m) => ({ memberId: m.id, firstName: m.first_name, lastName: m.last_name, kind: m.kind, owedCents: totals.get(m.id)!.owed, paidCents: totals.get(m.id)!.paid, past: m.status !== 'active' }))
    })

    app.post('/api/payments', { schema: { body: PaymentInput, response: { 201: Type.Object({ id: Type.Integer() }), 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!handlesMoney(me)) return reply.code(403).send({ error: 'not allowed' })
      const b = req.body
      if (b.cents === 0) return reply.code(400).send({ error: 'no amount' })
      if (!(await db.selectFrom('member').select('id').where('id', '=', b.memberId).where(inSection(db, (req.me!.sections ?? []).map((x) => x.id))).executeTakeFirst())) return reply.code(404).send({ error: 'no such member' })
      if (b.eventId && !(await db.selectFrom('event').select('id').where('id', '=', b.eventId).executeTakeFirst())) return reply.code(404).send({ error: 'no such event' })
      const { id } = await db.insertInto('payment').values({
        member_id: b.memberId, event_id: b.eventId, cents: b.cents, method: b.method, deposit: b.deposit, on_day: b.onDay,
        notes: b.notes.trim(), recorded_by: me.name, recorded_by_person: me.id, st_transaction_id: null, source: 'tracker',
      }).returning('id').executeTakeFirstOrThrow()
      // An e-transfer the family said it sent is this one: it is not left waiting to be confirmed, and counted, a second time.
      if (b.method === 'etransfer' && b.cents > 0) await db.updateTable('etransfer_notice').set({ status: 'received', payment_id: id, settled_by: me.name, settled_at: new Date() }).where('member_id', '=', b.memberId).where('status', '=', 'waiting').execute()
      await audit(db, me, b.cents > 0 ? 'payment recorded' : 'refund recorded', { payment: id, member: b.memberId, event: b.eventId, cents: b.cents })
      return reply.code(201).send({ id })
    })

    // A fundraiser's proceeds, shared out into wallets: one credit each, undone together.
    const fundraisers = async (section: number) => {
      const rows = await db.selectFrom('fundraiser').selectAll().where('section_id', '=', section).orderBy('on_day', 'desc').orderBy('id', 'desc').limit(100).execute()
      const shares = rows.length ? await db.selectFrom('payment').innerJoin('member', 'member.id', 'payment.member_id')
        .select(['payment.fundraiser_id', 'payment.cents', 'member.id', 'member.first_name', 'member.last_name']).where('payment.fundraiser_id', 'in', rows.map((r) => r.id)).orderBy('member.last_name').orderBy('member.first_name').execute() : []
      return rows.map((r) => ({
        id: r.id, name: r.name, onDay: String(r.on_day).slice(0, 10), totalCents: r.total_cents, recordedBy: r.recorded_by,
        shares: shares.filter((x) => x.fundraiser_id === r.id).map((x) => ({ memberId: x.id, name: `${x.first_name} ${x.last_name}`.trim(), cents: x.cents })),
      }))
    }
    app.get('/api/fundraisers', { schema: { response: { 200: Type.Array(Fundraiser), 403: Problem } } }, async (req, reply) => {
      if (!handlesMoney(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      return fundraisers(sectionOf(req.me!))
    })
    app.post('/api/fundraisers', { schema: { body: FundraiserInput, response: { 201: Type.Array(Fundraiser), 400: Problem, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!handlesMoney(me)) return reply.code(403).send({ error: 'not allowed' })
      const b = req.body
      const ids = [...new Set(b.shares.map((x) => x.memberId))]
      if (ids.length !== b.shares.length) return reply.code(400).send({ error: 'Someone is listed twice.' })
      const theirs = await db.selectFrom('member').select('id').where('id', 'in', ids).where(inSection(db, sectionOf(me))).execute()
      if (theirs.length !== ids.length) return reply.code(400).send({ error: 'Someone on the list is not in this section.' })
      const total = b.shares.reduce((n, x) => n + x.cents, 0)
      const id = await db.transaction().execute(async (tx) => {
        const f = await tx.insertInto('fundraiser').values({ section_id: sectionOf(me), name: b.name.trim(), on_day: b.onDay, total_cents: total, recorded_by: me.name, recorded_by_person: me.id }).returning('id').executeTakeFirstOrThrow()
        await tx.insertInto('payment').values(b.shares.map((x) => ({
          member_id: x.memberId, event_id: null, cents: x.cents, method: 'credit' as const, deposit: false, on_day: b.onDay,
          notes: `Fundraiser: ${b.name.trim()}`, recorded_by: me.name, recorded_by_person: me.id, st_transaction_id: null, source: 'tracker' as const, fundraiser_id: f.id,
        }))).execute()
        return f.id
      })
      await audit(db, me, 'fundraiser shared out', { fundraiser: id, people: ids.length, cents: total })
      return reply.code(201).send(await fundraisers(sectionOf(me)))
    })
    app.delete('/api/fundraisers/:id', { schema: { params: Id, response: { 200: Type.Array(Fundraiser), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!handlesMoney(me)) return reply.code(403).send({ error: 'not allowed' })
      // Its credits go with it.
      const gone = await db.deleteFrom('fundraiser').where('id', '=', req.params.id).where('section_id', 'in', (me.sections ?? []).map((x) => x.id)).returning(['name', 'total_cents']).executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such fundraiser' })
      await audit(db, me, 'fundraiser undone', { fundraiser: req.params.id, name: gone.name, cents: gone.total_cents })
      return fundraisers(sectionOf(me))
    })

    app.delete('/api/payments/:id', { schema: { params: Id, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!handlesMoney(me)) return reply.code(403).send({ error: 'not allowed' })
      const found = await db.selectFrom('payment').select('member_id').where('id', '=', req.params.id).executeTakeFirst()
      if (!found || !(await membersWithin(db, me, [found.member_id])).length) return reply.code(404).send({ error: 'no such payment' })
      const gone = await db.deleteFrom('payment').where('id', '=', req.params.id).returning(['member_id', 'event_id', 'cents']).executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such payment' })
      await audit(db, me, 'payment removed', { payment: req.params.id, member: gone.member_id, event: gone.event_id, cents: gone.cents })
      return reply.code(204).send(null)
    })

    // One member's own price at one event (0 waives it); DELETE goes back to the event's price.
    const PriceParams = Type.Object({ id: Type.Integer({ minimum: 1 }), memberId: Type.Integer({ minimum: 1 }) })
    const exists = async (id: number, memberId: number) =>
      !!(await db.selectFrom('event').select('id').where('id', '=', id).executeTakeFirst()) &&
      !!(await db.selectFrom('member').select('id').where('id', '=', memberId).executeTakeFirst())

    app.put('/api/events/:id/prices/:memberId', { schema: { params: PriceParams, body: PriceInput, response: { 204: Type.Null(), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!handlesMoney(me)) return reply.code(403).send({ error: 'not allowed' })
      const { id, memberId } = req.params
      if (!(await exists(id, memberId)) || !(await membersWithin(db, me, [memberId], [], true)).length) return reply.code(404).send({ error: 'not found' })
      await db.insertInto('event_cost_override').values({ event_id: id, member_id: memberId, cents: req.body.cents, source: 'tracker' })
        .onConflict((oc) => oc.columns(['event_id', 'member_id']).doUpdateSet({ cents: req.body.cents, source: 'tracker' })).execute()
      await audit(db, me, 'price set', { event: id, member: memberId, cents: req.body.cents })
      return reply.code(204).send(null)
    })

    app.delete('/api/events/:id/prices/:memberId', { schema: { params: PriceParams, response: { 204: Type.Null(), 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!handlesMoney(me)) return reply.code(403).send({ error: 'not allowed' })
      if (!(await membersWithin(db, me, [req.params.memberId], [], true)).length) return reply.code(204).send(null)
      await db.deleteFrom('event_cost_override').where('event_id', '=', req.params.id).where('member_id', '=', req.params.memberId).execute()
      await audit(db, me, 'price reset', { event: req.params.id, member: req.params.memberId })
      return reply.code(204).send(null)
    })
  }
}
