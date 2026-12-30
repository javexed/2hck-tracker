// Paying a balance: by card through the section's Square account, or by e-transfer to the section's address.
// IT setup keeps an account for each section; a family pays its own youth's balance.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { EtransferWaiting, PaymentAccount, PaymentAccountInput, PayWays, Problem, SquareCheck, type Me, withCardFee } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit, has, inSection, ownMemberIds } from '../rules.js'
import { charges, handlesMoney } from './fees.js'
import { dropLink, locations, makeLink, squareFor } from '../pay.js'

export function payRoutes(db: Kysely<Database>, sealer: Sealer, f: typeof fetch = fetch): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    const Section = Type.Object({ section: Type.Integer({ minimum: 1 }) })
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    // IT settings are the person's own to change, never a stand-in's.
    const it = (req: { me?: Me | null; realMe?: Me | null }) => !!req.me && req.me.id === req.realMe?.id && has(req.me, 'it')

    async function accounts() {
      const sections = await db.selectFrom('section').select(['id', 'name']).orderBy('position').execute()
      const kept = new Map((await db.selectFrom('payment_account').selectAll().execute()).map((a) => [a.section_id, a]))
      return sections.map((s) => {
        const a = kept.get(s.id)
        return { sectionId: s.id, section: s.name, square: { on: a?.square_on ?? false, env: a?.square_env ?? ('production' as const), hasToken: !!a?.square_token, location: a?.square_location ?? '', feePercent: (a?.fee_bp ?? 280) / 100, feeCents: a?.fee_fixed_cents ?? 30 }, etransfer: { email: a?.etransfer_email ?? '', note: a?.etransfer_note ?? '' } }
      })
    }
    app.get('/api/it/payments', { schema: { response: { 200: Type.Array(PaymentAccount), 403: Problem } } }, async (req, reply) => (it(req) ? accounts() : reply.code(403).send(no)))
    app.put('/api/it/payments/:section', { schema: { params: Section, body: PaymentAccountInput, response: { 200: Type.Array(PaymentAccount), 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!it(req)) return reply.code(403).send(no)
      const section = await db.selectFrom('section').select('id').where('id', '=', req.params.section).executeTakeFirst()
      if (!section) return reply.code(404).send({ error: 'no such section' })
      const b = req.body
      const before = await db.selectFrom('payment_account').select('square_token').where('section_id', '=', section.id).executeTakeFirst()
      const token = b.square.token.trim() ? sealer.seal(b.square.token.trim()) : before?.square_token ?? null
      if (b.square.on && (!token || !b.square.location.trim())) return reply.code(400).send({ error: 'Card payments need the access token and a location first.' })
      const email = b.etransfer.email.trim().toLowerCase()
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply.code(400).send({ error: 'That e-transfer address does not look like an email address.' })
      const values = { square_on: b.square.on, square_env: b.square.env, square_token: token, square_location: b.square.location.trim(), etransfer_email: email, etransfer_note: b.etransfer.note.trim(), ...(b.square.feePercent === undefined ? {} : { fee_bp: Math.round(b.square.feePercent * 100) }), ...(b.square.feeCents === undefined ? {} : { fee_fixed_cents: b.square.feeCents }), updated_by: req.me!.name, updated_at: new Date() }
      await db.insertInto('payment_account').values({ section_id: section.id, ...values }).onConflict((oc) => oc.column('section_id').doUpdateSet(values)).execute()
      await audit(db, req.me!, 'payment account changed', { section: section.id, square: b.square.on, newToken: !!b.square.token.trim(), etransfer: !!email })
      return accounts()
    })
    // Asks Square who the token belongs to: the places it may take payments at, to pick the location from.
    app.post('/api/it/payments/:section/check', { schema: { params: Section, body: Type.Object({ env: Type.Union([Type.Literal('production'), Type.Literal('sandbox')]), token: Type.String({ maxLength: 300 }) }), response: { 200: SquareCheck, 403: Problem } } }, async (req, reply) => {
      if (!it(req)) return reply.code(403).send(no)
      const kept = await db.selectFrom('payment_account').select('square_token').where('section_id', '=', req.params.section).executeTakeFirst()
      const token = req.body.token.trim() || (kept?.square_token ? sealer.open<string>(kept.square_token) : '')
      if (!token) return { ok: false, message: 'Enter the access token first.', locations: [] }
      try {
        const list = await locations(f, { env: req.body.env, token })
        return { ok: true, message: list.length ? `Square answered: ${list.length} ${list.length === 1 ? 'location' : 'locations'}.` : 'Square answered, but this account has no location.', locations: list }
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : 'Square could not be reached.', locations: [] }
      }
    })

    // What a member owes and how it can be paid: for the family, and for those who handle money.
    const mayPay = async (me: Me, memberId: number) => handlesMoney(me) || (await ownMemberIds(db, me)).has(memberId)
    async function owing(memberId: number) {
      const owed = (await charges(db, { memberIds: [memberId] })).reduce((n, c) => n + c.owed, 0)
      const { paid } = await db.selectFrom('payment').select((eb) => eb.fn.sum<string | null>('cents').as('paid')).where('member_id', '=', memberId).executeTakeFirstOrThrow()
      return owed - Number(paid ?? 0)
    }
    const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
    const reference = (m: { id: number; first_name: string; last_name: string }) => `${m.first_name} ${m.last_name.charAt(0)} #${m.id}`.replace(/\s+/g, ' ')
    /** A sandbox account takes pretend payments only: its card button is for those trying the tracker out (IT, testers), never for families. */
    const tests = (req: { realMe?: Me | null }) => !!req.realMe && (has(req.realMe, 'it') || has(req.realMe, 'tester'))
    async function ways(memberId: number, me: Me, trying: boolean) {
      const member = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'section_id']).where('id', '=', memberId).executeTakeFirst()
      if (!member) return null
      const account = await db.selectFrom('payment_account').select(['etransfer_email', 'etransfer_note', 'fee_bp', 'fee_fixed_cents']).where('section_id', '=', member.section_id).executeTakeFirst()
      const sent = await db.selectFrom('etransfer_notice').select(['id', 'cents', 'said_at']).where('member_id', '=', memberId).where('status', '=', 'waiting').orderBy('id', 'desc').executeTakeFirst()
      const waiting = await db.selectFrom('payment_link').select(['url', 'cents', 'charge_cents as chargeCents']).where('member_id', '=', memberId).where('status', '=', 'open').where('created_at', '>', new Date(Date.now() - 86400000)).orderBy('id', 'desc').executeTakeFirst()
      const owes = await owing(memberId)
      const square = await squareFor(db, sealer, member.section_id)
      const showCard = !!square && (square.env !== 'sandbox' || trying)
      return {
        member,
        ways: {
          owingCents: owes, cardCents: withCardFee(owes, account?.fee_bp ?? 0, account?.fee_fixed_cents ?? 0), card: showCard, waiting: showCard ? waiting ?? null : null,
          // The reference goes in the e-transfer's message, so the treasurer can tell whose it is.
          etransfer: account?.etransfer_email ? { email: account.etransfer_email, note: account.etransfer_note, reference: reference(member), sent: sent ? { id: sent.id, cents: sent.cents, on: sent.said_at.toISOString() } : null } : null,
          mayConfirm: handlesMoney(me),
        },
      }
    }
    app.get('/api/members/:id/pay', { schema: { params: Id, response: { 200: PayWays, 404: Problem } } }, async (req, reply) => {
      const w = (await mayPay(req.me!, req.params.id)) ? await ways(req.params.id, req.me!, tests(req)) : null
      return w ? w.ways : reply.code(404).send({ error: 'no such member' })
    })
    // Starts a card payment for the whole balance: Square makes the page, the payer is sent there.
    app.post('/api/members/:id/pay/card', { schema: { params: Id, body: Type.Optional(Type.Union([Type.Null(), Type.Object({ /** Left out: yes. */ coverFee: Type.Optional(Type.Boolean()) })])), response: { 200: Type.Object({ url: Type.String() }), 404: Problem, 409: Problem, 502: Problem } } }, async (req, reply) => {
      const me = req.me!
      const w = (await mayPay(me, req.params.id)) ? await ways(req.params.id, me, tests(req)) : null
      if (!w) return reply.code(404).send({ error: 'no such member' })
      if (w.ways.owingCents <= 0) return reply.code(409).send({ error: 'Nothing is owing.' })
      // One started and still waiting for the same amount is used again, so a second tap does not make a second charge.
      // The payer chooses whether to cover the card fee; without it the card is charged what is owing and the section carries the fee.
      const charge = req.body?.coverFee === false ? w.ways.owingCents : w.ways.cardCents
      const account = await squareFor(db, sealer, w.member.section_id)
      if (!account || !w.ways.card) return reply.code(409).send({ error: 'Card payments are not set up for this section.' })
      if (w.ways.waiting && w.ways.waiting.cents === w.ways.owingCents && w.ways.waiting.chargeCents === charge) return { url: w.ways.waiting.url }
      try {
        const name = `${w.member.first_name} ${w.member.last_name.charAt(0)}`.trim()
        const link = await makeLink(f, account, { name: `Scouting fees: ${name}`, cents: charge, note: `Tracker member #${w.member.id}` })
        // The links this one replaces are taken away at Square, so a page left open cannot be paid as well. Where that fails,
        // the link stays looked at: a payment on it still reaches the wallet.
        const old = await db.updateTable('payment_link').set({ status: 'cancelled' }).where('member_id', '=', w.member.id).where('status', '=', 'open').returning(['id', 'square_link_id']).execute()
        for (const o of old) await dropLink(f, account, o.square_link_id).then(() => db.updateTable('payment_link').set({ gone: true }).where('id', '=', o.id).execute(), () => undefined)
        await db.insertInto('payment_link').values({ section_id: w.member.section_id, member_id: w.member.id, cents: w.ways.owingCents, charge_cents: charge, square_link_id: link.linkId, square_order_id: link.orderId, url: link.url, created_by: me.name }).execute()
        await audit(db, me, 'card payment started', { member: w.member.id, cents: w.ways.owingCents, charged: charge })
        return { url: link.url }
      } catch (e) {
        return reply.code(502).send({ error: e instanceof Error ? e.message : 'Square could not be reached.' })
      }
    })

    // "I have sent it": the family says the e-transfer for the balance is on its way. Nothing is recorded as paid
    // until someone who handles money says it arrived.
    app.post('/api/members/:id/pay/etransfer', { schema: { params: Id, response: { 200: PayWays, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      const w = (await mayPay(me, req.params.id)) ? await ways(req.params.id, me, tests(req)) : null
      if (!w) return reply.code(404).send({ error: 'no such member' })
      if (!w.ways.etransfer) return reply.code(409).send({ error: 'E-transfer is not set up for this section.' })
      if (w.ways.owingCents <= 0) return reply.code(409).send({ error: 'Nothing is owing.' })
      if (!w.ways.etransfer.sent) {
        const n = await db.insertInto('etransfer_notice').values({ section_id: w.member.section_id, member_id: w.member.id, cents: w.ways.owingCents, said_by: me.name, payment_id: null, settled_at: null }).returning('id').executeTakeFirstOrThrow()
        await audit(db, me, 'e-transfer said sent', { notice: n.id, member: w.member.id, cents: w.ways.owingCents })
      }
      return (await ways(req.params.id, me, tests(req)))!.ways
    })
    // Those waiting, for whoever handles money in the sections they see.
    const mine = (me: Me) => (me.sections ?? []).map((x) => x.id)
    app.get('/api/pay/etransfers', { schema: { response: { 200: Type.Array(EtransferWaiting), 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!handlesMoney(me)) return reply.code(403).send(no)
      const rows = await db.selectFrom('etransfer_notice').innerJoin('member', 'member.id', 'etransfer_notice.member_id')
        .select(['etransfer_notice.id', 'etransfer_notice.cents', 'etransfer_notice.said_at', 'etransfer_notice.said_by', 'member.id as member_id', 'member.first_name', 'member.last_name'])
        .where('etransfer_notice.status', '=', 'waiting').where(inSection(db, mine(me))).orderBy('etransfer_notice.id').execute()
      return rows.map((r) => ({ id: r.id, memberId: r.member_id, name: `${r.first_name} ${r.last_name}`.trim(), cents: r.cents, on: r.said_at.toISOString(), saidBy: r.said_by, reference: reference({ id: r.member_id, first_name: r.first_name, last_name: r.last_name }) }))
    })
    // It arrived (the payment is recorded) or it did not (the family may say so again).
    app.post('/api/pay/etransfers/:id', { schema: { params: Id, body: Type.Object({ received: Type.Boolean(), cents: Type.Optional(Type.Integer({ minimum: 1, maximum: 10000000 })) }), response: { 200: Type.Object({ ok: Type.Boolean() }), 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!handlesMoney(me)) return reply.code(403).send(no)
      const n = await db.selectFrom('etransfer_notice').innerJoin('member', 'member.id', 'etransfer_notice.member_id').select(['etransfer_notice.id', 'etransfer_notice.member_id', 'etransfer_notice.cents', 'etransfer_notice.status'])
        .where('etransfer_notice.id', '=', req.params.id).where(inSection(db, mine(me))).executeTakeFirst()
      if (!n) return reply.code(404).send({ error: 'no such e-transfer' })
      const cents = req.body.cents ?? n.cents
      const done = await db.transaction().execute(async (tx) => {
        // Only one of two people answering at once settles it, so it is never recorded twice.
        const took = await tx.updateTable('etransfer_notice').set({ status: req.body.received ? 'received' : 'not_received', settled_by: me.name, settled_at: new Date() }).where('id', '=', n.id).where('status', '=', 'waiting').returning('id').executeTakeFirst()
        if (!took) return false
        if (req.body.received) {
          const p = await tx.insertInto('payment').values({ member_id: n.member_id, event_id: null, cents, method: 'etransfer', deposit: false, on_day: day(new Date()), notes: 'E-transfer', recorded_by: me.name, recorded_by_person: me.id, st_transaction_id: null, source: 'tracker' }).returning('id').executeTakeFirstOrThrow()
          await tx.updateTable('etransfer_notice').set({ payment_id: p.id }).where('id', '=', n.id).execute()
        }
        return true
      })
      if (!done) return reply.code(409).send({ error: 'Someone has already answered this one.' })
      await audit(db, me, req.body.received ? 'e-transfer received' : 'e-transfer not received', { notice: n.id, member: n.member_id, cents })
      return { ok: true }
    })
  }
}
