// IT: setting up how email and texts are sent (Twilio for texts, Twilio SendGrid
// for email). Only for people with "it", as themselves (never as a stand-in).
// Secrets are sealed on the way in and are never sent back to a browser.
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { SendingInput, AmazonInput, Problem, SendGridInput, SendingResult, SendingSetup, SendingTry, TwilioInput, ImportsSummary } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit, has } from '../rules.js'
import { checkSendGrid, checkTwilio, planOf, providers, sendEmail, sendSms, sendsVia, type Fetch } from '../sender.js'
import { checkAmazon, queueOk, sendEmailAmazon, sendSmsAmazon } from '../amazon.js'
import { maskEmail, maskPhone, phoneOf } from './messages.js'

export function itRoutes(db: Kysely<Database>, sealer: Sealer, mode: 'off' | 'test', f: Fetch = fetch, kick: () => void = () => {}): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    const allowed = (req: FastifyRequest) => !!req.me && req.me.id === req.realMe?.id && has(req.me, 'it')
    const emailLike = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

    async function setup(): Promise<SendingSetup> {
      const rows = await db.selectFrom('sending_setting').selectAll().execute()
      const of = (p: 'twilio' | 'sendgrid' | 'amazon') => {
        const r = rows.find((x) => x.provider === p)
        return { d: r?.details ?? {}, saved: { enabled: !!r?.enabled, hasSecret: !!r?.secret, updatedAt: r ? r.updated_at.toISOString() : null, updatedBy: r?.updated_by ?? '' } }
      }
      const t = of('twilio'), s = of('sendgrid'), z = of('amazon')
      const plan = await planOf(db)
      const via = sendsVia(rows, plan)
      const week = new Date(Date.now() - 7 * 86400_000)
      const held = await db.selectFrom('wire').select((eb) => eb.fn.countAll<string>().as('n')).where('status', '=', 'held').where('at', '>', week).executeTakeFirstOrThrow()
      const pretty = (p: string) => p.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3')
      const waiting = await db.selectFrom('wire').select((eb) => eb.fn.countAll<string>().as('n')).where('status', '=', 'queued').executeTakeFirstOrThrow()
      const bad = await db.selectFrom('wire').select(['channel', 'email', 'error', 'at']).where('status', '=', 'failed').orderBy('id', 'desc').limit(20).execute()
      return {
        test: mode === 'test',
        twilio: { accountSid: t.d.accountSid ?? '', apiKeySid: t.d.apiKeySid ?? '', from: t.d.from ?? '', ...t.saved },
        sendgrid: { fromEmail: s.d.fromEmail ?? '', fromName: s.d.fromName ?? '', replyTo: s.d.replyTo ?? '', ...s.saved },
        amazon: { accessKeyId: z.d.accessKeyId ?? '', region: z.d.region || 'ca-central-1', fromEmail: z.d.fromEmail ?? '', fromName: z.d.fromName ?? '', replyTo: z.d.replyTo ?? '', smsFrom: z.d.smsFrom ?? '', smsIn: z.d.smsIn ?? '', useEmail: z.d.useEmail === 'yes', useSms: z.d.useSms === 'yes', ...z.saved },
        via: mode === 'test' ? { email: '', sms: '' } : via,
        provider: plan.provider || (z.saved.enabled || (!t.saved.enabled && !s.saved.enabled) ? 'amazon' as const : 'twilio' as const),
        email: { audience: plan.email, pilot: plan.emailPilot },
        sms: { audience: plan.sms, pilot: (plan.smsPilot ? sealer.open<string[]>(plan.smsPilot) : []).map(pretty) },
        held: Number(held.n),
        waiting: Number(waiting.n),
        failures: bad.map((w) => ({ channel: w.channel, to: maskEmail(w.email), error: w.error, at: w.at.toISOString() })),
      }
    }
    /** Save one provider. An empty secret keeps the one already saved. Switching on needs everything filled in. */
    async function save(req: FastifyRequest, provider: 'twilio' | 'sendgrid' | 'amazon', details: Record<string, string>, secret: string, enabled: boolean, needs: string[]): Promise<string | null> {
      const before = await db.selectFrom('sending_setting').select('secret').where('provider', '=', provider).executeTakeFirst()
      const sealed = secret.trim() ? sealer.seal(secret.trim()) : before?.secret ?? null
      if (enabled && (!sealed || needs.some((k) => !details[k]))) return 'Fill in every field before switching this on.'
      const values = { details: JSON.stringify(details) as unknown as Record<string, string>, secret: sealed, enabled, updated_at: new Date(), updated_by: req.me!.name }
      await db.insertInto('sending_setting').values({ provider, ...values }).onConflict((oc) => oc.column('provider').doUpdateSet(values)).execute()
      await audit(db, req.me!, 'sending setup changed', { provider, enabled, secretChanged: !!secret.trim() })
      return null
    }

    // For the IT page's list of imports: when each last loaded, and how many MyScouts differences wait for an answer.
    app.get('/api/it/imports', { schema: { response: { 200: ImportsSummary, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const last = await db.selectFrom('audit').select(['action', (eb) => eb.fn.max('at').as('at')]).where('action', 'in', ['scoutstracker import loaded', 'myscouts import loaded', 'myscouts daily update loaded']).groupBy('action').execute()
      const at = (action: string) => last.find((l) => l.action === action)?.at?.toISOString() ?? null
      const open = await db.selectFrom('myscouts_decision').select((eb) => eb.fn.countAll<string>().as('n')).where('decided', 'is', null).executeTakeFirstOrThrow()
      return { scoutsTrackerLoadedAt: at('scoutstracker import loaded'), myScoutsLoadedAt: [at('myscouts import loaded'), at('myscouts daily update loaded')].filter((x): x is string => !!x).sort().pop() ?? null, toDecide: Number(open.n) }
    })

    app.get('/api/it/sending', { schema: { response: { 200: SendingSetup, 403: Problem } } }, async (req, reply) => (allowed(req) ? setup() : reply.code(403).send(no)))

    app.put('/api/it/sending/twilio', { schema: { body: TwilioInput, response: { 200: SendingSetup, 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const b = req.body
      const accountSid = b.accountSid.trim(), apiKeySid = b.apiKeySid.trim()
      const from = b.from.trim().startsWith('MG') ? b.from.trim() : b.from.trim() ? phoneOf(b.from) ?? '' : ''
      if (accountSid && !/^AC[0-9a-f]{32}$/i.test(accountSid)) return reply.code(400).send({ error: 'The Account SID starts with AC and is 34 characters long.' })
      if (apiKeySid && !/^SK[0-9a-f]{32}$/i.test(apiKeySid)) return reply.code(400).send({ error: 'An API key SID starts with SK and is 34 characters long.' })
      if (b.from.trim() && !from) return reply.code(400).send({ error: 'Send from: a number like 905-555-0123, or a Messaging Service SID starting with MG.' })
      const problem = await save(req, 'twilio', { accountSid, apiKeySid, from }, b.secret, b.enabled, ['accountSid', 'from'])
      return problem ? reply.code(400).send({ error: problem }) : setup()
    })

    app.put('/api/it/sending/sendgrid', { schema: { body: SendGridInput, response: { 200: SendingSetup, 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const b = req.body
      const fromEmail = b.fromEmail.trim().toLowerCase(), replyTo = b.replyTo.trim().toLowerCase()
      if (fromEmail && !emailLike(fromEmail)) return reply.code(400).send({ error: 'Send from: that does not look like an email address.' })
      if (replyTo && !emailLike(replyTo)) return reply.code(400).send({ error: 'Replies go to: that does not look like an email address.' })
      const problem = await save(req, 'sendgrid', { fromEmail, fromName: b.fromName.trim(), replyTo }, b.secret, b.enabled, ['fromEmail'])
      return problem ? reply.code(400).send({ error: problem }) : setup()
    })

    app.put('/api/it/sending/amazon', { schema: { body: AmazonInput, response: { 200: SendingSetup, 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const b = req.body
      const accessKeyId = b.accessKeyId.trim(), region = b.region.trim().toLowerCase()
      const fromEmail = b.fromEmail.trim().toLowerCase(), replyTo = b.replyTo.trim().toLowerCase(), raw = b.smsFrom.trim()
      // A number is kept as +1…; a sender ID, pool or ARN is kept as typed.
      const smsFrom = /^[\d\s().+-]+$/.test(raw) ? phoneOf(raw) ?? '' : raw
      if (accessKeyId && !/^[A-Z0-9]{16,40}$/.test(accessKeyId)) return reply.code(400).send({ error: 'The access key ID is 20 capital letters and digits, usually starting with AKIA.' })
      if (region && !/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) return reply.code(400).send({ error: 'The region looks like ca-central-1.' })
      if (fromEmail && !emailLike(fromEmail)) return reply.code(400).send({ error: 'Send from: that does not look like an email address.' })
      if (replyTo && !emailLike(replyTo)) return reply.code(400).send({ error: 'Replies go to: that does not look like an email address.' })
      if (raw && !smsFrom) return reply.code(400).send({ error: 'Texts from: a number like 905-555-0123, or a sender ID or pool from Amazon.' })
      if (b.useEmail && !fromEmail) return reply.code(400).send({ error: 'To send email through Amazon, fill in the address to send from.' })
      if (b.useSms && !smsFrom) return reply.code(400).send({ error: 'To send texts through Amazon, fill in what to send them from.' })
      const smsIn = (await db.selectFrom('sending_setting').select('details').where('provider', '=', 'amazon').executeTakeFirst())?.details.smsIn ?? ''
      const problem = await save(req, 'amazon', { accessKeyId, region, fromEmail, fromName: b.fromName.trim(), replyTo, smsFrom, smsIn, useEmail: b.useEmail ? 'yes' : '', useSms: b.useSms ? 'yes' : '' }, b.secret, b.enabled, ['accessKeyId', 'region'])
      return problem ? reply.code(400).send({ error: problem }) : setup()
    })

    // The whole page in one go: one provider for both channels, the sender details, and who really receives.
    app.put('/api/it/sending', { schema: { body: SendingInput, response: { 200: SendingSetup, 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const b = req.body, bad = (error: string) => reply.code(400).send({ error })
      const amazonOn = b.provider === 'amazon'
      const accessKeyId = b.amazon.accessKeyId.trim(), region = b.amazon.region.trim().toLowerCase(), rawFrom = b.amazon.smsFrom.trim()
      const smsFrom = /^[\d\s().+-]+$/.test(rawFrom) ? phoneOf(rawFrom) ?? '' : rawFrom
      const accountSid = b.twilio.accountSid.trim(), apiKeySid = b.twilio.apiKeySid.trim()
      const from = b.twilio.from.trim().startsWith('MG') ? b.twilio.from.trim() : b.twilio.from.trim() ? phoneOf(b.twilio.from) ?? '' : ''
      const fromEmail = b.email.fromEmail.trim().toLowerCase(), replyTo = b.email.replyTo.trim().toLowerCase(), fromName = b.email.fromName.trim()
      if (accessKeyId && !/^[A-Z0-9]{16,40}$/.test(accessKeyId)) return bad('The access key ID is 20 capital letters and digits, usually starting with AKIA.')
      if (region && !/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) return bad('The region looks like ca-central-1.')
      const smsIn = (b.amazon.smsIn ?? '').trim()
      if (smsIn && !queueOk(smsIn)) return bad('Replies queue: the address of an Amazon queue, like https://sqs.ca-central-1.amazonaws.com/123456789012/name.')
      if (rawFrom && !smsFrom) return bad('Texts from: a number like 905-555-0123, or a sender ID or pool from Amazon.')
      if (accountSid && !/^AC[0-9a-f]{32}$/i.test(accountSid)) return bad('The Account SID starts with AC and is 34 characters long.')
      if (apiKeySid && !/^SK[0-9a-f]{32}$/i.test(apiKeySid)) return bad('An API key SID starts with SK and is 34 characters long.')
      if (b.twilio.from.trim() && !from) return bad('Texts from: a number like 905-555-0123, or a Messaging Service SID starting with MG.')
      if (fromEmail && !emailLike(fromEmail)) return bad('Send from: that does not look like an email address.')
      if (replyTo && !emailLike(replyTo)) return bad('Replies go to: that does not look like an email address.')
      const emailPilot = [...new Set(b.email.pilot.map((e) => e.trim().toLowerCase()).filter(Boolean))]
      const wrong = emailPilot.find((e) => !emailLike(e))
      if (wrong) return bad(`Pilot list: “${wrong}” does not look like an email address.`)
      const typed = b.sms.pilot.map((p) => p.trim()).filter(Boolean)
      const off = typed.find((p) => !phoneOf(p))
      if (off) return bad(`Pilot list: “${off}” does not look like a mobile number.`)
      const smsPilot = [...new Set(typed.map((p) => phoneOf(p)!))]

      // Is what is saved, with what was just typed, enough for the chosen provider to send?
      const before = await db.selectFrom('sending_setting').select(['provider', 'secret']).execute()
      const has = (p: string, typedSecret: string) => !!typedSecret.trim() || !!before.find((r) => r.provider === p)?.secret
      const zOk = has('amazon', b.amazon.secret) && !!accessKeyId && !!region
      const emailOk = !!fromEmail && (amazonOn ? zOk : has('sendgrid', b.sendgridSecret))
      const smsOk = amazonOn ? zOk && !!smsFrom : has('twilio', b.twilio.secret) && !!accountSid && !!from
      if (b.email.audience !== 'off' && !emailOk) return bad('Email: fill in the provider and the address to send from before switching it on.')
      if (b.sms.audience !== 'off' && !smsOk) return bad('Text messages: fill in the provider and the number to send from before switching them on.')

      await save(req, 'amazon', { accessKeyId, region, fromEmail, fromName, replyTo, smsFrom, smsIn, useEmail: amazonOn && fromEmail ? 'yes' : '', useSms: amazonOn && smsFrom ? 'yes' : '' }, b.amazon.secret, amazonOn && zOk, [])
      await save(req, 'twilio', { accountSid, apiKeySid, from }, b.twilio.secret, !amazonOn && has('twilio', b.twilio.secret) && !!accountSid && !!from, [])
      await save(req, 'sendgrid', { fromEmail, fromName, replyTo }, b.sendgridSecret, !amazonOn && has('sendgrid', b.sendgridSecret) && !!fromEmail, [])
      const plan = { provider: b.provider, email_audience: b.email.audience, sms_audience: b.sms.audience, email_pilot: emailPilot, sms_pilot: smsPilot.length ? sealer.seal(smsPilot) : null, updated_at: new Date(), updated_by: req.me!.name }
      await db.insertInto('sending_plan').values(plan).onConflict((oc) => oc.column('only_row').doUpdateSet(plan)).execute()
      await audit(db, req.me!, 'who receives messages changed', { provider: b.provider, email: b.email.audience, texts: b.sms.audience, emailPilot: emailPilot.length, textPilot: smsPilot.length })
      return setup()
    })

    // Send what was held for the pilot (the last week's), now that the list or the audience has changed.
    app.post('/api/it/sending/release', { schema: { response: { 200: SendingSetup, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const again = await db.updateTable('wire').set({ status: 'queued', attempts: 0, error: '' }).where('status', '=', 'held').where('direction', '=', 'out').where('at', '>', new Date(Date.now() - 7 * 86400_000)).returning(['message_id', 'channel', 'email']).execute()
      for (const w of again) if (w.message_id) await db.updateTable('message_delivery').set({ status: 'queued', detail: '' }).where('message_id', '=', w.message_id).where('channel', '=', w.channel).where('email', '=', w.email).execute()
      await audit(db, req.me!, 'held messages queued again', { count: again.length })
      if (mode !== 'test') kick()
      return setup()
    })

    const Provider = Type.Object({ provider: Type.Union([Type.Literal('twilio'), Type.Literal('sendgrid'), Type.Literal('amazon')]) })
    // Ask the provider whether the saved details work. Sends nothing.
    app.post('/api/it/sending/check/:provider', { schema: { params: Provider, response: { 200: SendingResult, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const p = await providers(db, sealer)
      const out = req.params.provider === 'amazon' ? (p.amazon ? await checkAmazon(p.amazon, f) : { ok: false, detail: 'Save the Amazon details first.' })
        : req.params.provider === 'twilio'
        ? (p.twilio ? await checkTwilio(p.twilio, f) : { ok: false, detail: 'Save the Twilio details first.' })
        : (p.sendgrid ? await checkSendGrid(p.sendgrid, f) : { ok: false, detail: 'Save the SendGrid details first.' })
      return { ok: out.ok, detail: out.detail }
    })

    // One real email or text, to an address typed here. Works before sending is switched on; never in test mode.
    app.post('/api/it/sending/try', { schema: { body: SendingTry, response: { 200: SendingResult, 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      if (mode === 'test') return reply.code(400).send({ error: 'This copy of the tracker is in test mode: it never sends anything.' })
      const p = await providers(db, sealer)
      const z = (await db.selectFrom('sending_setting').select('details').where('provider', '=', 'amazon').executeTakeFirst())?.details ?? {}
      const stamp = new Date().toLocaleString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' })
      if (req.body.channel === 'sms') {
        const to = phoneOf(req.body.to)
        if (!to) return reply.code(400).send({ error: 'That does not look like a mobile number: use ten digits, like 905-555-0123.' })
        // Through whoever IT chose for texts, set up or not yet switched on.
        const amazon = z.useSms === 'yes' && !!z.smsFrom
        if (amazon ? !p.amazon : !p.twilio) return reply.code(400).send({ error: `Save the ${amazon ? 'Amazon' : 'Twilio'} details first.` })
        const text = `Test text from the Scouts tracker, ${stamp}.`
        const out = amazon ? await sendSmsAmazon(p.amazon!, to, text, f) : await sendSms(p.twilio!, to, text, f)
        await audit(db, req.me!, 'test text sent', { to: maskPhone(to), ok: out.ok, through: amazon ? 'amazon' : 'twilio' })
        return { ok: out.ok, detail: out.ok ? `${amazon ? 'Amazon' : 'Twilio'} took it for ${maskPhone(to)}. It should arrive within a minute.` : out.detail }
      }
      const to = req.body.to.trim().toLowerCase()
      if (!emailLike(to)) return reply.code(400).send({ error: 'That does not look like an email address.' })
      const amazon = z.useEmail === 'yes' && !!z.fromEmail
      if (amazon ? !p.amazon : !p.sendgrid) return reply.code(400).send({ error: `Save the ${amazon ? 'Amazon' : 'SendGrid'} details first.` })
      const mail = { to, subject: 'Test email from the Scouts tracker', body: `This is a test email from the Scouts tracker, sent ${stamp} by ${req.me!.name}.\n\nIf it reached your inbox (not the junk folder), email sending works.` }
      const out = amazon ? await sendEmailAmazon(p.amazon!, mail, f) : await sendEmail(p.sendgrid!, mail, f)
      await audit(db, req.me!, 'test email sent', { to: maskEmail(to), ok: out.ok, through: amazon ? 'amazon' : 'sendgrid' })
      return { ok: out.ok, detail: out.ok ? `${amazon ? 'Amazon' : 'SendGrid'} took it for ${to}. Check the inbox, and the junk folder.` : out.detail }
    })

    // Try again everything that failed in the last week (after fixing the setup).
    app.post('/api/it/sending/retry', { schema: { response: { 200: SendingSetup, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const again = await db.updateTable('wire').set({ status: 'queued', attempts: 0, error: '' }).where('status', '=', 'failed').where('direction', '=', 'out').where('at', '>', new Date(Date.now() - 7 * 86400_000)).returning(['message_id', 'channel', 'email']).execute()
      for (const w of again) if (w.message_id) await db.updateTable('message_delivery').set({ status: 'queued', detail: '' }).where('message_id', '=', w.message_id).where('channel', '=', w.channel).where('email', '=', w.email).execute()
      await audit(db, req.me!, 'failed messages queued again', { count: again.length })
      return setup()
    })
  }
}
