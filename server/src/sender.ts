// Real sending: text messages through Twilio and email through Twilio SendGrid.
// Each email or text is a "wire" row; those marked queued are handed to the
// provider here, one after another, and the outcome is written back. Nothing is
// sent in test mode, or for a provider that has not been set up and switched on.
import type { Kysely } from 'kysely'
import type { Audience, Database } from './db.js'
import type { Sealer } from './crypto.js'
import { sendEmailAmazon, sendSmsAmazon, type Amazon } from './amazon.js'
import { emailHtml } from './emailhtml.js'

export interface Twilio { accountSid: string; apiKeySid: string; from: string; secret: string }
export interface SendGrid { fromEmail: string; fromName: string; replyTo: string; secret: string }
export interface Outcome { ok: boolean; id: string; detail: string; again: boolean }
export type Fetch = typeof fetch

const short = (s: string) => s.replace(/\s+/g, ' ').slice(0, 300)
const failed = (status: number, detail: string): Outcome => ({ ok: false, id: '', detail: short(detail), again: status === 429 || status >= 500 })
const unreached = (e: unknown): Outcome => ({ ok: false, id: '', detail: `could not reach the provider: ${short(e instanceof Error ? e.message : String(e))}`, again: true })
const twilioAuth = (t: Twilio) => `Basic ${Buffer.from(`${t.apiKeySid || t.accountSid}:${t.secret}`).toString('base64')}`

export async function sendSms(t: Twilio, to: string, body: string, f: Fetch = fetch): Promise<Outcome> {
  try {
    const form = new URLSearchParams({ To: to, Body: body })
    // A messaging service (MG…) or a number of the account.
    form.set(t.from.startsWith('MG') ? 'MessagingServiceSid' : 'From', t.from)
    const r = await f(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.accountSid)}/Messages.json`, {
      method: 'POST', headers: { authorization: twilioAuth(t), 'content-type': 'application/x-www-form-urlencoded' }, body: form, signal: AbortSignal.timeout(20_000),
    })
    const j = (await r.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number }
    return r.ok && j.sid ? { ok: true, id: j.sid, detail: '', again: false } : failed(r.status, `Twilio: ${j.message ?? r.status}${j.code ? ` (${j.code})` : ''}`)
  } catch (e) {
    return unreached(e)
  }
}

export async function sendEmail(s: SendGrid, m: { to: string; subject: string; body: string; html?: string; attachmentName?: string; attachment?: string }, f: Fetch = fetch): Promise<Outcome> {
  try {
    const r = await f('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST', headers: { authorization: `Bearer ${s.secret}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        personalizations: [{ to: [{ email: m.to }] }],
        from: { email: s.fromEmail, ...(s.fromName ? { name: s.fromName } : {}) },
        ...(s.replyTo ? { reply_to: { email: s.replyTo } } : {}),
        subject: m.subject, content: [{ type: 'text/plain', value: m.body }, ...(m.html ? [{ type: 'text/html', value: m.html }] : [])],
        ...(m.attachment && m.attachmentName ? { attachments: [{ content: Buffer.from(m.attachment, 'utf8').toString('base64'), filename: m.attachmentName, type: 'text/calendar', disposition: 'attachment' }] } : {}),
        // Links are left as written: no click or open tracking of families.
        tracking_settings: { click_tracking: { enable: false, enable_text: false }, open_tracking: { enable: false } },
      }),
    })
    if (r.ok) return { ok: true, id: r.headers.get('x-message-id') ?? '', detail: '', again: false }
    const j = (await r.json().catch(() => ({}))) as { errors?: { message?: string }[] }
    return failed(r.status, `SendGrid: ${j.errors?.map((e) => e.message).join('; ') || r.status}`)
  } catch (e) {
    return unreached(e)
  }
}

/** Do the saved details work? Asks the provider about the account, sends nothing. */
export async function checkTwilio(t: Twilio, f: Fetch = fetch): Promise<Outcome> {
  try {
    const r = await f(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(t.accountSid)}.json`, { headers: { authorization: twilioAuth(t) }, signal: AbortSignal.timeout(20_000) })
    const j = (await r.json().catch(() => ({}))) as { friendly_name?: string; status?: string; type?: string; message?: string }
    return r.ok ? { ok: true, id: '', detail: `Twilio account “${j.friendly_name ?? ''}”: ${j.status ?? 'ok'}${j.type === 'Trial' ? ' (trial: texts only reach numbers verified in Twilio)' : ''}`, again: false } : failed(r.status, `Twilio: ${j.message ?? r.status}`)
  } catch (e) {
    return unreached(e)
  }
}
export async function checkSendGrid(s: SendGrid, f: Fetch = fetch): Promise<Outcome> {
  try {
    const r = await f('https://api.sendgrid.com/v3/scopes', { headers: { authorization: `Bearer ${s.secret}` }, signal: AbortSignal.timeout(20_000) })
    const j = (await r.json().catch(() => ({}))) as { scopes?: string[]; errors?: { message?: string }[] }
    if (!r.ok) return failed(r.status, `SendGrid: ${j.errors?.map((e) => e.message).join('; ') || r.status}`)
    return j.scopes?.includes('mail.send') ? { ok: true, id: '', detail: 'SendGrid accepts the key, and it may send mail.', again: false } : { ok: false, id: '', detail: 'SendGrid accepts the key, but it lacks the “Mail Send” permission.', again: false }
  } catch (e) {
    return unreached(e)
  }
}

/** The providers as saved, secrets opened. Null when one is not complete. */
export async function providers(db: Kysely<Database>, sealer: Sealer) {
  const rows = await db.selectFrom('sending_setting').selectAll().execute()
  const of = (p: 'twilio' | 'sendgrid' | 'amazon') => rows.find((r) => r.provider === p)
  const t = of('twilio'), s = of('sendgrid'), z = of('amazon')
  const amazon: Amazon | null = z?.secret && z.details.accessKeyId && z.details.region
    ? { accessKeyId: z.details.accessKeyId, secret: sealer.open<string>(z.secret), region: z.details.region, fromEmail: z.details.fromEmail ?? '', fromName: z.details.fromName ?? '', replyTo: z.details.replyTo ?? '', smsFrom: z.details.smsFrom ?? '', smsIn: z.details.smsIn ?? '' } : null
  const plan = await planOf(db)
  const via = sendsVia(rows, plan)
  const twilio: Twilio | null = t?.secret && t.details.accountSid && t.details.from
    ? { accountSid: t.details.accountSid, apiKeySid: t.details.apiKeySid ?? '', from: t.details.from, secret: sealer.open<string>(t.secret) } : null
  const sendgrid: SendGrid | null = s?.secret && s.details.fromEmail
    ? { fromEmail: s.details.fromEmail, fromName: s.details.fromName ?? '', replyTo: s.details.replyTo ?? '', secret: sealer.open<string>(s.secret) } : null
  const pilot = { email: new Set(plan.emailPilot), sms: new Set(plan.smsPilot ? sealer.open<string[]>(plan.smsPilot) : []) }
  return { twilio, sendgrid, amazon, via, plan, pilot, sms: via.sms === 'amazon' ? !!amazon : via.sms === 'twilio' && !!twilio, email: via.email === 'amazon' ? !!amazon : via.email === 'sendgrid' && !!sendgrid }
}
/** Which channels really send, without opening any secret. */
export async function switchedOn(db: Kysely<Database>, mode: 'off' | 'test') {
  if (mode === 'test') return { email: false, sms: false, pilot: false }
  const plan = await planOf(db)
  const via = sendsVia(await db.selectFrom('sending_setting').select(['provider', 'enabled', 'details', 'secret']).execute(), plan)
  return { email: !!via.email, sms: !!via.sms, pilot: (!!via.email && plan.email === 'pilot') || (!!via.sms && plan.sms === 'pilot') }
}

/** Who really receives each channel: nobody, the pilot list, or everyone. Off until IT says otherwise. */
export async function planOf(db: Kysely<Database>): Promise<{ provider: '' | 'amazon' | 'twilio'; email: Audience; sms: Audience; emailPilot: string[]; smsPilot: Buffer | null }> {
  const p = await db.selectFrom('sending_plan').selectAll().executeTakeFirst()
  return { provider: p?.provider ?? '', email: p?.email_audience ?? 'off', sms: p?.sms_audience ?? 'off', emailPilot: p?.email_pilot ?? [], smsPilot: p?.sms_pilot ?? null }
}

/**
 * Who sends each channel. Amazon takes email or texts when IT chose it for that channel and
 * it is filled in and switched on; otherwise SendGrid sends email and Twilio texts, when they are.
 */
export function sendsVia(rows: { provider: string; enabled: boolean; details: Record<string, string>; secret: unknown }[], plan?: { email: Audience; sms: Audience }): { email: '' | 'sendgrid' | 'amazon'; sms: '' | 'twilio' | 'amazon' } {
  const on = (p: string, needs: string[]) => rows.find((r) => r.provider === p && r.enabled && r.secret && needs.every((k) => r.details[k]))
  const z = on('amazon', ['accessKeyId', 'region'])
  return {
    // With a plan, a channel that is off sends through nobody, whatever is set up.
    email: plan?.email === 'off' ? '' : z?.details.useEmail === 'yes' && z.details.fromEmail ? 'amazon' : on('sendgrid', ['fromEmail']) ? 'sendgrid' : '',
    sms: plan?.sms === 'off' ? '' : z?.details.useSms === 'yes' && z.details.smsFrom ? 'amazon' : on('twilio', ['accountSid', 'from']) ? 'twilio' : '',
  }
}

const TRIES = 3
let draining = false
/** Hand every waiting email and text to its provider. One run at a time; a second call while one runs does nothing. */
/**
 * The day's digest: the emails that waited for it, for each address, become one. With a single one it goes as it is.
 * Returns how many emails were folded into another.
 */
export async function combineDigests(db: Kysely<Database>, now = new Date()): Promise<number> {
  const due = await db.selectFrom('wire').select(['id', 'email', 'subject', 'body', 'message_id']).where('status', '=', 'queued').where('direction', '=', 'out').where('channel', '=', 'email').where('digest', '=', true).where('not_before', '<=', now).orderBy('id').execute()
  let folded = 0
  const byEmail = new Map<string, typeof due>()
  for (const w of due) byEmail.set(w.email, [...(byEmail.get(w.email) ?? []), w])
  for (const [, rows] of byEmail) {
    const [first, ...rest] = rows
    if (!rest.length) { await db.updateTable('wire').set({ digest: false }).where('id', '=', first!.id).execute(); continue }
    const body = rows.map((w, i) => `${i + 1}. ${w.subject}\n\n${w.body}`).join('\n\n────────\n\n')
    await db.transaction().execute(async (tx) => {
      await tx.updateTable('wire').set({ digest: false, subject: `Today from your Scouters: ${rows.length} messages`, body, attachment_name: '', attachment: '' }).where('id', '=', first!.id).execute()
      await tx.updateTable('wire').set({ status: 'sent', digest: false, provider_id: `digest:${first!.id}`, error: '' }).where('id', 'in', rest.map((w) => w.id)).execute()
      for (const w of rest) if (w.message_id) await tx.updateTable('message_delivery').set({ status: 'sent', detail: 'Sent in the day’s digest.', at: now }).where('message_id', '=', w.message_id).where('channel', '=', 'email').where('email', '=', w.email).execute()
    })
    folded += rest.length
  }
  return folded
}

export async function drain(db: Kysely<Database>, sealer: Sealer, f: Fetch = fetch): Promise<number> {
  if (draining) return 0
  draining = true
  let done = 0
  try {
    for (;;) {
      await combineDigests(db)
      const batch = await db.selectFrom('wire').selectAll().where('status', '=', 'queued').where('direction', '=', 'out').where((eb) => eb.or([eb('not_before', 'is', null), eb('not_before', '<=', new Date())])).orderBy('id').limit(25).execute()
      if (!batch.length) break
      const p = await providers(db, sealer)
      let retrying = 0
      for (const w of batch) {
        let out: Outcome
        const HELD: Outcome = { ok: false, id: '', detail: 'Not sent: not on the pilot list.', again: false }
        let held = false
        if (w.channel === 'email') {
          const mail = { to: w.email, subject: w.subject, body: w.body, html: emailHtml(w.body, (p.via.email === 'amazon' ? p.amazon?.fromName : p.sendgrid?.fromName) ?? ''), attachmentName: w.attachment_name, attachment: w.attachment }
          held = !!p.email && p.plan.email === 'pilot' && !p.pilot.email.has(w.email.toLowerCase())
          out = held ? HELD : p.email && p.via.email === 'amazon' && p.amazon ? await sendEmailAmazon(p.amazon, mail, f) : p.email && p.sendgrid ? await sendEmail(p.sendgrid, mail, f) : { ok: false, id: '', detail: 'Email sending is switched off.', again: false }
        } else {
          const pref = await db.selectFrom('contact_preference').select('phone').where('email', '=', w.email).where('sms', '!=', 'none').executeTakeFirst()
          const phone = pref?.phone ? sealer.open<string>(pref.phone) : null
          held = !!phone && !!p.sms && p.plan.sms === 'pilot' && !p.pilot.sms.has(phone)
          out = !phone ? { ok: false, id: '', detail: 'They no longer take texts.', again: false }
            : held ? HELD
            : p.sms && p.via.sms === 'amazon' && p.amazon ? await sendSmsAmazon(p.amazon, phone, w.body, f)
            : p.sms && p.twilio ? await sendSms(p.twilio, phone, w.body, f)
            : { ok: false, id: '', detail: 'Text sending is switched off.', again: false }
        }
        const attempts = w.attempts + 1
        const again = !out.ok && out.again && attempts < TRIES
        if (again) retrying++
        const status = out.ok ? 'sent' as const : again ? 'queued' as const : held ? 'held' as const : 'failed' as const
        await db.updateTable('wire').set({ status, provider_id: out.id, error: out.detail, attempts }).where('id', '=', w.id).execute()
        if (w.message_id && !again)
          await db.updateTable('message_delivery').set({ status, detail: out.detail, at: new Date() }).where('message_id', '=', w.message_id).where('channel', '=', w.channel).where('email', '=', w.email).execute()
        done++
      }
      // What is left is waiting to be tried again: leave it for the next run.
      if (retrying === batch.length) break
    }
  } finally {
    draining = false
  }
  return done
}

/** An email from the tracker itself: read in the test centre in test mode, sent when email is switched on, otherwise dropped. */
export async function emailOut(db: Kysely<Database>, mode: 'off' | 'test', to: string[], subject: string, body: string, file?: { name: string; text: string }): Promise<boolean> {
  const list = [...new Set(to)].filter((e) => e && !e.endsWith('@test.invalid'))
  const status = mode === 'test' ? ('test' as const) : (await switchedOn(db, mode)).email ? ('queued' as const) : null
  if (!status || !list.length) return false
  await db.insertInto('wire').values(list.map((email) => ({ status, direction: 'out' as const, channel: 'email' as const, email, subject, body, ...(file ? { attachment_name: file.name, attachment: file.text } : {}) }))).execute()
  return true
}
