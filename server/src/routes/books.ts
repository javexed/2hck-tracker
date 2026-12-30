// The books of the section in view (the Group has its own): money in and out, a budget by category for
// each Scouting year, receipts, and lines brought in from the bank's CSV file.
// Those who handle money keep them; the commissioner and the committee read them. Any Scouter who sees the
// roster may hand in a receipt for their own spending, and sees only their own.
import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { approves, SCOUTER_CHOICES, ScouterLevel, ReceiptGuess, ReceiptReading, BankImportInput, BankPreview, BankPreviewInput, Books, BudgetInput, FILE_MAX_BYTES, LedgerInput, Problem, type Me } from 'shared'
import type { Database } from '../db.js'
import { audit, has, inSection, onCalendars, scouterTicks, sectionOf, seesRoster } from '../rules.js'
import { readBank } from '../bank.js'
import { pickReceipt, type ReadLine } from '../receipt.js'
import { handlesMoney } from './fees.js'
import { fileType } from './files.js'

/** The Scouting year a day falls in: 1 September to 31 August. */
export const yearOf = (day: string) => { const y = Number(day.slice(0, 4)) - (day.slice(5) < '09-01' ? 1 : 0); return `${y}-${y + 1}` }
const span = (year: string) => ({ from: `${year.slice(0, 4)}-09-01`, to: `${year.slice(5)}-08-31` })

export function booksRoutes(db: Kysely<Database>, reader: { ocrUrl?: string; fetch?: typeof fetch } = {}): FastifyPluginAsync {
  return async (fastify) => {
    fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: FILE_MAX_BYTES }, (_req, body, done) => done(null, body))
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }
    const gone = { error: 'no longer there' }
    const keeps = (me: Me) => handlesMoney(me)
    const reads = (me: Me) => keeps(me) || approves(me.role)
    const claims = (me: Me) => seesRoster(me)
    const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })

    /** Receipts are read when the reader is installed and IT has turned it on. */
    const reading = async () => !!reader.ocrUrl && (await db.selectFrom('troop_setting').select('value').where('key', '=', 'receipt_reading').executeTakeFirst())?.value === 'on'

    async function all(me: Me, year = yearOf(today())) {
      const section = sectionOf(me)
      const full = reads(me)
      const { from, to } = span(year)
      let q = db.selectFrom('ledger_entry').leftJoin('event', 'event.id', 'ledger_entry.event_id').selectAll('ledger_entry').select('event.title as event_title')
        .where('ledger_entry.section_id', '=', section).where('ledger_entry.on_day', '>=', from).where('ledger_entry.on_day', '<=', to)
      if (!full) q = q.where('ledger_entry.claimed_by_person', '=', me.id)
      const rows = await q.orderBy('ledger_entry.on_day', 'desc').orderBy('ledger_entry.id', 'desc').execute()
      const entries = rows.map((e) => ({
        id: e.id, onDay: String(e.on_day).slice(0, 10), kind: e.kind, cents: e.cents, category: e.category, description: e.description, eventId: e.event_id, eventTitle: e.event_title ?? '',
        receipt: e.file_id ? e.file_name : '', fromBank: !!e.bank_ref, reconciled: e.reconciled, claimedBy: e.claimed_by, settled: e.settled, mine: e.claimed_by_person === me.id, addedBy: e.added_by,
      }))
      const budget = full ? await db.selectFrom('budget_line').selectAll().where('section_id', '=', section).where('year', '=', year).execute() : []
      const byCategory = new Map<string, { kind: 'in' | 'out'; category: string; budgetCents: number; actualCents: number }>()
      const line = (kind: 'in' | 'out', category: string) => { const k = `${kind}|${category}`; if (!byCategory.has(k)) byCategory.set(k, { kind, category, budgetCents: 0, actualCents: 0 }); return byCategory.get(k)! }
      for (const b of budget) line(b.kind, b.category).budgetCents = b.cents
      if (full) for (const e of entries) line(e.kind, e.category || 'Other').actualCents += e.cents
      const sum = (kind: 'in' | 'out') => (full ? entries.filter((e) => e.kind === kind).reduce((n, e) => n + e.cents, 0) : 0)
      const wallets = full ? await db.selectFrom('payment').select((eb) => eb.fn.sum<string>('cents').as('cents')).where('on_day', '>=', from).where('on_day', '<=', to)
        .where('member_id', 'in', db.selectFrom('member').select('id').where(inSection(db, section))).executeTakeFirst() : undefined
      const years = full ? (await db.selectFrom('ledger_entry').select('on_day').where('section_id', '=', section).execute()).map((r) => yearOf(String(r.on_day).slice(0, 10))) : []
      const events = await db.selectFrom('event').select(['id', 'title', 'starts_at']).where(onCalendars([section])).where('starts_at', '>', new Date(Date.now() - 120 * 86400000)).orderBy('starts_at', 'desc').limit(80).execute()
      return {
        year, years: [...new Set([yearOf(today()), year, ...years, ...(full ? (await db.selectFrom('budget_line').select('year').distinct().where('section_id', '=', section).execute()).map((b) => b.year) : [])])].sort().reverse(),
        entries,
        categories: [...byCategory.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.category.localeCompare(b.category)),
        inCents: sum('in'), outCents: sum('out'), walletsCents: Number(wallets?.cents ?? 0),
        owedCents: entries.filter((e) => e.claimedBy && !e.settled).reduce((n, e) => n + e.cents, 0),
        events: events.map((e) => ({ id: e.id, title: e.title, startsAt: e.starts_at.toISOString() })),
        may: { keep: keeps(me), claim: claims(me), read: await reading() },
      }
    }
    const Year = Type.Object({ year: Type.Optional(Type.String({ pattern: '^\\d{4}-\\d{4}$' })) })
    const eventOf = async (me: Me, id: number | null) => (id && (await db.selectFrom('event').select('id').where('id', '=', id).where(onCalendars([sectionOf(me)])).executeTakeFirst()) ? id : null)

    app.get('/api/books', { schema: { querystring: Year, response: { 200: Books, 403: Problem } } }, async (req, reply) => (reads(req.me!) || claims(req.me!) ? all(req.me!, req.query.year) : reply.code(403).send(no)))

    // An entry by someone who keeps the books; or, from any other Scouter, their own spending to be paid back.
    app.post('/api/books/entries', { schema: { body: LedgerInput, response: { 201: Type.Object({ id: Type.Integer(), books: Books }), 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      const b = req.body
      if (!keeps(me) && !(claims(me) && b.kind === 'out')) return reply.code(403).send(no)
      const claim = !keeps(me) || b.settled === false
      const row = await db.insertInto('ledger_entry').values({
        section_id: sectionOf(me), on_day: b.onDay, kind: b.kind, cents: b.cents, category: b.category.trim(), description: b.description.trim(), event_id: await eventOf(me, b.eventId), added_by: me.name,
        ...(claim ? { claimed_by_person: me.id, claimed_by: me.name, settled: false } : {}),
      }).returning('id').executeTakeFirstOrThrow()
      await audit(db, me, claim ? 'receipt handed in' : 'books: entry added', { entry: row.id, kind: b.kind, cents: b.cents })
      return reply.code(201).send({ id: row.id, books: await all(me, yearOf(b.onDay)) })
    })

    /** The entry, if this person may change it: those who keep the books any; a Scouter their own claim until it is paid back. */
    async function own(me: Me, id: number) {
      const e = await db.selectFrom('ledger_entry').selectAll().where('id', '=', id).where('section_id', '=', sectionOf(me)).executeTakeFirst()
      if (!e) return null
      return keeps(me) || (claims(me) && e.claimed_by_person === me.id && !e.settled) ? e : null
    }
    app.put('/api/books/entries/:id', { schema: { params: Id, body: LedgerInput, response: { 200: Books, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const e = await own(me, req.params.id)
      if (!e) return reply.code(404).send(gone)
      const b = req.body
      if (!keeps(me) && b.kind !== 'out') return reply.code(403).send(no)
      await db.updateTable('ledger_entry').set({
        on_day: b.onDay, kind: b.kind, cents: b.cents, category: b.category.trim(), description: b.description.trim(), event_id: await eventOf(me, b.eventId),
        ...(keeps(me) && b.settled !== undefined ? { settled: b.settled } : {}),
      }).where('id', '=', e.id).execute()
      await audit(db, me, keeps(me) && b.settled && !e.settled ? 'receipt paid back' : 'books: entry changed', { entry: e.id })
      return all(me, yearOf(b.onDay))
    })
    app.delete('/api/books/entries/:id', { schema: { params: Id, response: { 200: Books, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const e = await own(me, req.params.id)
      if (!e) return reply.code(404).send(gone)
      await db.deleteFrom('ledger_entry').where('id', '=', e.id).execute()
      await audit(db, me, 'books: entry removed', { entry: e.id, kind: e.kind, cents: e.cents, on: String(e.on_day).slice(0, 10) })
      return all(me, yearOf(String(e.on_day).slice(0, 10)))
    })

    // The receipt: a photo or a PDF.
    app.put('/api/books/entries/:id/receipt', { bodyLimit: FILE_MAX_BYTES, schema: { params: Id, querystring: Type.Object({ name: Type.String({ minLength: 1, maxLength: 150 }) }), response: { 200: Books, 400: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      const e = await own(me, req.params.id)
      if (!e) return reply.code(404).send(gone)
      const data = req.body
      if (!Buffer.isBuffer(data) || !data.length) return reply.code(400).send({ error: 'no file' })
      const name = req.query.name.replace(/[\\/\u0000-\u001f]/g, ' ').trim()
      const type = fileType(data, name)
      if (!type || !/^(image\/(png|jpeg)|application\/pdf)$/.test(type)) return reply.code(400).send({ error: 'A photo (JPEG or PNG) or a PDF only.' })
      const sha256 = createHash('sha256').update(data).digest('hex')
      const file = (await db.selectFrom('file').select('id').where('sha256', '=', sha256).executeTakeFirst())
        ?? (await db.insertInto('file').values({ sha256, type, bytes: data.length, data }).returning('id').executeTakeFirstOrThrow())
      await db.updateTable('ledger_entry').set({ file_id: file.id, file_name: name }).where('id', '=', e.id).execute()
      await audit(db, me, 'books: receipt attached', { entry: e.id, bytes: data.length })
      return all(me, yearOf(String(e.on_day).slice(0, 10)))
    })
    app.get('/api/books/entries/:id/receipt', { schema: { params: Id } }, async (req, reply) => {
      const me = req.me!
      const e = await db.selectFrom('ledger_entry').innerJoin('file', 'file.id', 'ledger_entry.file_id').select(['ledger_entry.file_name', 'ledger_entry.claimed_by_person', 'file.type', 'file.data'])
        .where('ledger_entry.id', '=', req.params.id).where('ledger_entry.section_id', '=', sectionOf(me)).executeTakeFirst()
      if (!e || !(reads(me) || (claims(me) && e.claimed_by_person === me.id))) return reply.code(404).send({ error: 'no such file' })
      return reply.header('content-type', e.type).header('x-content-type-options', 'nosniff').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(e.file_name)}`).header('cache-control', 'private, no-store').send(e.data)
    })

    // Reading a photo before it is saved: the picture goes to the reader beside the app and nowhere else, and is not kept by this.
    app.post('/api/books/receipt/read', { bodyLimit: FILE_MAX_BYTES, schema: { response: { 200: ReceiptGuess, 400: Problem, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keeps(me) && !claims(me)) return reply.code(403).send(no)
      const nothing = { cents: null, onDay: null, vendor: '' }
      const data = req.body
      if (!Buffer.isBuffer(data) || !data.length) return reply.code(400).send({ error: 'no file' })
      if (!(await reading()) || !/^image\/(png|jpeg)$/.test(fileType(data, 'receipt.jpg') ?? '')) return nothing
      try {
        const res = await (reader.fetch ?? fetch)(`${reader.ocrUrl}/read`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(data), signal: AbortSignal.timeout(25_000) })
        if (!res.ok) return nothing
        const { lines } = (await res.json()) as { lines: ReadLine[] }
        return pickReceipt(Array.isArray(lines) ? lines : [], today())
      } catch { return nothing }
    })
    const it = (req: { me?: Me | null; realMe?: Me | null }) => !!req.me && req.me.id === req.realMe?.id && has(req.me, 'it')
    const readingState = async () => ({ available: !!reader.ocrUrl, on: await reading() })
    app.get('/api/it/receipts', { schema: { response: { 200: ReceiptReading, 403: Problem } } }, async (req, reply) => (it(req) ? readingState() : reply.code(403).send(no)))
    app.put('/api/it/receipts', { schema: { body: Type.Object({ on: Type.Boolean() }), response: { 200: ReceiptReading, 403: Problem } } }, async (req, reply) => {
      if (!it(req)) return reply.code(403).send(no)
      const value = req.body.on ? 'on' : 'off'
      await db.insertInto('troop_setting').values({ key: 'receipt_reading', value }).onConflict((oc) => oc.column('key').doUpdateSet({ value })).execute()
      await audit(db, req.me!, `receipt reading turned ${value}`, {})
      return readingState()
    })

    // What a Scouter (a leader who is not senior) may do beside seeing the roster.
    app.get('/api/it/scouter', { schema: { response: { 200: ScouterLevel, 403: Problem } } }, async (req, reply) => (it(req) ? { permissions: await scouterTicks(db) } : reply.code(403).send(no)))
    app.put('/api/it/scouter', { schema: { body: ScouterLevel, response: { 200: ScouterLevel, 403: Problem } } }, async (req, reply) => {
      if (!it(req)) return reply.code(403).send(no)
      const value = SCOUTER_CHOICES.filter((p) => req.body.permissions.includes(p)).join(',')
      await db.insertInto('troop_setting').values({ key: 'scouter_permissions', value }).onConflict((oc) => oc.column('key').doUpdateSet({ value })).execute()
      await audit(db, req.me!, 'Scouter permissions changed', { permissions: value })
      return { permissions: await scouterTicks(db) }
    })

    app.put('/api/books/budget', { schema: { body: BudgetInput, response: { 200: Books, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keeps(me)) return reply.code(403).send(no)
      const section = sectionOf(me)
      const lines = new Map(req.body.lines.filter((l) => l.category.trim()).map((l) => [`${l.kind}|${l.category.trim()}`, { section_id: section, year: req.body.year, kind: l.kind, category: l.category.trim(), cents: l.cents }]))
      await db.transaction().execute(async (tx) => {
        await tx.deleteFrom('budget_line').where('section_id', '=', section).where('year', '=', req.body.year).execute()
        if (lines.size) await tx.insertInto('budget_line').values([...lines.values()]).execute()
      })
      await audit(db, me, 'books: budget saved', { year: req.body.year, lines: lines.size })
      return all(me, req.body.year)
    })

    // The bank's file: read here, shown for checking, and nothing written until it is brought in.
    app.post('/api/books/bank/preview', { bodyLimit: 2_500_000, schema: { body: BankPreviewInput, response: { 200: BankPreview, 400: Problem, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keeps(me)) return reply.code(403).send(no)
      const read = readBank(req.body.csv)
      if ('error' in read) return reply.code(400).send(read)
      const section = sectionOf(me)
      const have = await db.selectFrom('ledger_entry').select(['id', 'on_day', 'kind', 'cents', 'category', 'description', 'bank_ref', 'reconciled']).where('section_id', '=', section).execute()
      const known = new Set(have.map((e) => e.bank_ref).filter(Boolean))
      const days = (a: string, b: string) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 86400000
      const word = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 2).slice(0, 2).join(' ')
      // How lines like this one were filed before.
      const filed = new Map<string, string>()
      for (const e of have) if (e.category && e.bank_ref && word(e.description)) filed.set(`${e.kind}|${word(e.description)}`, e.category)
      const taken = new Set<number>()
      return {
        skipped: read.skipped,
        lines: read.lines.map((l) => {
          if (known.has(l.ref)) return { ...l, status: 'known' as const, matchId: null, matchSays: '', category: '' }
          // The same amount, the same way, within five days, and not yet seen at the bank: likely the same thing.
          const m = have.find((e) => !e.bank_ref && !e.reconciled && !taken.has(e.id) && e.kind === l.kind && e.cents === l.cents && days(String(e.on_day).slice(0, 10), l.onDay) <= 5)
          if (m) { taken.add(m.id); return { ...l, status: 'match' as const, matchId: m.id, matchSays: `${String(m.on_day).slice(0, 10)} ${m.description || m.category}`.trim(), category: m.category } }
          return { ...l, status: 'new' as const, matchId: null, matchSays: '', category: filed.get(`${l.kind}|${word(l.description)}`) ?? '' }
        }),
      }
    })
    app.post('/api/books/bank/import', { schema: { body: BankImportInput, response: { 200: Type.Object({ added: Type.Integer(), matched: Type.Integer(), books: Books }), 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!keeps(me)) return reply.code(403).send(no)
      const section = sectionOf(me)
      let added = 0, matched = 0
      await db.transaction().execute(async (tx) => {
        for (const l of req.body.lines) {
          if (l.matchId) {
            const hit = await tx.updateTable('ledger_entry').set({ reconciled: true, bank_ref: l.ref }).where('id', '=', l.matchId).where('section_id', '=', section).where('bank_ref', 'is', null).returning('id').executeTakeFirst()
            if (hit) matched++
            continue
          }
          const row = await tx.insertInto('ledger_entry').values({ section_id: section, on_day: l.onDay, kind: l.kind, cents: l.cents, category: l.category.trim(), description: l.description.trim(), event_id: null, bank_ref: l.ref, reconciled: true, added_by: me.name })
            .onConflict((oc) => oc.columns(['section_id', 'bank_ref']).where('bank_ref', 'is not', null).doNothing()).returning('id').executeTakeFirst()
          if (row) added++
        }
      })
      await audit(db, me, 'books: bank lines brought in', { added, matched })
      return { added, matched, books: await all(me) }
    })
  }
}
