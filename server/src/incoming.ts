// Texts that come in. A reply of YES, NO or MAYBE answers the question last
// asked of that phone ("Is Sam coming to …?"); STOP ends texts; anything else
// goes to the Scouter team's inbox as a message from that person.
import type { Kysely, Selectable } from 'kysely'
import type { Database, EventTable } from './db.js'
import type { Sealer } from './crypto.js'
import { providers, drain, type Fetch } from './sender.js'
import { textsIn, textDone } from './amazon.js'
import { notify } from './routes/inbox.js'

type Answer = 'yes' | 'no' | 'maybe'
type Mode = 'off' | 'test'
const TZ = 'America/Toronto'

/** The answer a reply starts with, and what else it says. */
export function answerIn(text: string): { answer: Answer; rest: string } | null {
  const m = /^\s*(yes|yep|yup|yeah|oui|y|no|nope|non|n|maybe|m|not sure|unsure)\b[\s.,!:;-]*(.*)$/is.exec(text)
  if (!m) return null
  const w = m[1]!.toLowerCase()
  return { answer: /^(y|o)/.test(w) ? 'yes' : /^(m|not sure|unsure)/.test(w) ? 'maybe' : 'no', rest: m[2]!.trim() }
}
const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' })
const question = (first: string, e: { title: string; starts_at: Date }) => `Is ${first} coming to ${e.title} (${dayOf(e.starts_at)})? Reply YES, NO or MAYBE.`
export const takesAnswers = (e: Pick<Selectable<EventTable>, 'signups_open' | 'no_attendance' | 'status' | 'starts_at' | 'ends_at'>) =>
  e.signups_open && !e.no_attendance && e.status !== 'cancelled' && (e.ends_at ?? e.starts_at) > new Date()

/**
 * The questions an invitation asks one address by text: one per member, the first now
 * (its wording is returned, to go at the end of the text) and the rest as each is answered.
 * Earlier questions still open for that address wait their turn behind these: a reply always answers
 * the question asked last, and once this invitation is answered the older ones are asked again.
 */
export async function startAsks(db: Kysely<Database>, email: string, memberIds: number[], event: Selectable<EventTable>, messageId: number): Promise<string> {
  if (!memberIds.length || !takesAnswers(event)) return ''
  const members = await db.selectFrom('member').select(['id', 'first_name']).where('id', 'in', memberIds).orderBy('first_name').orderBy('id').execute()
  if (!members.length) return ''
  const open = db.updateTable('sms_ask').where('email', '=', email).where('state', 'in', ['waiting', 'asked'])
  await open.set({ state: 'dropped' }).where('event_id', '=', event.id).where('member_id', 'in', members.map((m) => m.id)).execute()
  await open.set({ state: 'waiting' }).execute()
  await db.insertInto('sms_ask').values(members.map((m, i) => ({ email, member_id: m.id, event_id: event.id, message_id: messageId, state: i === 0 ? 'asked' as const : 'waiting' as const, asked_at: i === 0 ? new Date() : null }))).execute()
  return question(members[0]!.first_name, event)
}

const SAID: Record<Answer, string> = { yes: 'is going to', no: 'is not going to', maybe: 'is a maybe for' }
const out = (db: Kysely<Database>, mode: Mode, email: string, body: string) =>
  db.insertInto('wire').values({ status: mode === 'test' ? 'test' : 'queued', direction: 'out', channel: 'sms', email, body }).execute()

/** A reply that answers the open question of one of these addresses. Null when there is none, or the reply is not an answer. */
export async function answerByText(db: Kysely<Database>, mode: Mode, emails: string[], text: string): Promise<{ did: string; rest: string } | null> {
  const said = answerIn(text)
  if (!said || !emails.length) return null
  const ask = await db.selectFrom('sms_ask').selectAll().where('email', 'in', emails).where('state', '=', 'asked').orderBy('asked_at', 'desc').orderBy('id', 'desc').executeTakeFirst()
  if (!ask) return null
  const event = await db.selectFrom('event').selectAll().where('id', '=', ask.event_id).executeTakeFirstOrThrow()
  const member = await db.selectFrom('member').select(['first_name']).where('id', '=', ask.member_id).executeTakeFirstOrThrow()
  if (!takesAnswers(event)) {
    await db.updateTable('sms_ask').set({ state: 'dropped' }).where('email', '=', ask.email).where('state', 'in', ['waiting', 'asked']).execute()
    await out(db, mode, ask.email, `Sign-ups for ${event.title} are closed. Please ask a Scouter.`)
    return { did: 'Sign-ups are closed: they were told so.', rest: said.rest }
  }
  const person = await db.selectFrom('person').select('name').where('email', '=', ask.email).where('active', '=', true).executeTakeFirst()
  const values = { answer: said.answer, at: new Date(), recorded_by: `${person?.name ?? ask.email} (by text)`, st_status: null, source: 'tracker' as const }
  await db.insertInto('event_signup').values({ event_id: event.id, member_id: ask.member_id, ...values }).onConflict((oc) => oc.columns(['event_id', 'member_id']).doUpdateSet(values)).execute()
  await db.updateTable('sms_ask').set({ state: 'answered', answer: said.answer, answered_at: new Date() }).where('id', '=', ask.id).execute()
  await db.insertInto('audit').values({ person_id: null, action: 'event answer by text', detail: JSON.stringify({ event: event.id, member: ask.member_id, answer: said.answer }) }).execute()
  // The next question, if one waits, is asked in the same text: the rest of this invitation first, then older ones still unanswered.
  const waiting = await db.selectFrom('sms_ask').innerJoin('member', 'member.id', 'sms_ask.member_id').innerJoin('event', 'event.id', 'sms_ask.event_id')
    .select(['sms_ask.id', 'member.first_name', 'event.title', 'event.starts_at', 'event.ends_at', 'event.signups_open', 'event.no_attendance', 'event.status'])
    .where('sms_ask.email', '=', ask.email).where('sms_ask.state', '=', 'waiting').orderBy('sms_ask.created_at', 'desc').orderBy('sms_ask.id').execute()
  const next = waiting.find((w) => takesAnswers(w))
  const closed = waiting.filter((w) => !takesAnswers(w)).map((w) => w.id)
  if (closed.length) await db.updateTable('sms_ask').set({ state: 'dropped' }).where('id', 'in', closed).execute()
  if (next) await db.updateTable('sms_ask').set({ state: 'asked', asked_at: new Date() }).where('id', '=', next.id).execute()
  await out(db, mode, ask.email, `Got it: ${member.first_name} ${SAID[said.answer]} ${event.title}.${next ? ` ${question(next.first_name, next)}` : ''}`)
  return { did: `Recorded: ${member.first_name} ${SAID[said.answer]} ${event.title}.${next ? ` Asked about ${next.first_name} next.` : ''}`, rest: said.rest }
}

/** A text for the Scouter team: added to the conversation it answers, or a new one. */
export async function textToInbox(db: Kysely<Database>, mode: Mode, email: string, author: string, body: string): Promise<number> {
  const person = await db.selectFrom('person').select(['id']).where('email', '=', email).where('active', '=', true).executeTakeFirst()
  const week = new Date(Date.now() - 7 * 86400_000)
  const open = await db.selectFrom('thread').selectAll().where('started_by_email', '=', email).where('subject', '=', 'Text message').where('status', '!=', 'closed').where('updated_at', '>', week).orderBy('id', 'desc').executeTakeFirst()
  const t = open
    ? await db.updateTable('thread').set({ status: 'waiting', updated_at: new Date() }).where('id', '=', open.id).returningAll().executeTakeFirstOrThrow()
    : await db.insertInto('thread').values({ subject: 'Text message', started_by: person?.id ?? null, started_by_name: author, started_by_email: email }).returningAll().executeTakeFirstOrThrow()
  await db.insertInto('thread_message').values({ thread_id: t.id, from_team: false, person_id: person?.id ?? null, author, body }).execute()
  await notify(db, mode, t, { fromTeam: false, author, authorEmail: email, body })
  return t.id
}

/** One text that came in from a phone number (+1…). Says what was done with it. */
export async function takeText(db: Kysely<Database>, sealer: Sealer, mode: Mode, t: { from: string; body: string; id: string }): Promise<string> {
  const body = t.body.trim()
  const known = (await db.selectFrom('contact_preference').select(['email', 'phone', 'sms']).where('phone', 'is not', null).execute()).filter((p) => sealer.open<string>(p.phone!) === t.from)
  const emails = known.map((k) => k.email)
  // An address ending in @test.invalid is never written to.
  const email = emails[0] ?? `text-${t.from.slice(-4)}@test.invalid`
  const kept = await db.insertInto('wire').values({ status: mode === 'test' ? 'test' : 'sent', direction: 'in', channel: 'sms', email, body, provider_id: t.id })
    .onConflict((oc) => oc.doNothing()).returning('id').executeTakeFirst()
  if (!kept) return 'seen before'
  // Amazon answers STOP itself and sends them no more texts; the tracker shows it on their choice. HELP is Amazon's to answer.
  if (/^(stop|stopall|arr[eê]t|unsubscribe|cancel|end|quit)$/i.test(body)) {
    if (emails.length) await db.updateTable('contact_preference').set({ sms: 'none', consent_at: null, updated_at: new Date() }).where('email', 'in', emails).execute()
    await db.insertInto('audit').values({ person_id: null, action: 'texts stopped by reply', detail: JSON.stringify({ addresses: emails.length }) }).execute()
    return 'texts stopped'
  }
  if (/^(help|info|start|unstop)$/i.test(body) || !body) return 'left to the provider'
  const answered = await answerByText(db, mode, emails, body)
  if (answered && answered.rest.split(/\s+/).filter(Boolean).length < 3) return answered.did
  const person = emails.length ? await db.selectFrom('person').select(['name', 'email']).where('email', 'in', emails).where('active', '=', true).executeTakeFirst() : undefined
  const kids = !person && emails.length ? await db.selectFrom('member_viewer').innerJoin('member', 'member.id', 'member_viewer.member_id').select(['member.first_name', 'member.last_name']).where('member_viewer.email', 'in', emails).execute() : []
  const author = person?.name ?? (kids.length ? `Family of ${kids.map((k) => `${k.first_name} ${k.last_name}`.trim()).join(', ')}` : emails.length ? email : `Unknown number ending ${t.from.slice(-4)}`)
  await textToInbox(db, mode, person?.email ?? email, author, body)
  return answered ? `${answered.did} The rest went to the inbox.` : 'to the inbox'
}

/** Take what is waiting at Amazon. -1 when texts do not come in (not set up, or texts are off); otherwise how many were taken. */
export async function listenOnce(db: Kysely<Database>, sealer: Sealer, mode: Mode, f: Fetch = fetch, waitSeconds = 10): Promise<number> {
  if (mode === 'test') return -1
  const p = await providers(db, sealer)
  if (!p.amazon?.smsIn || p.via.sms !== 'amazon') return -1
  const texts = await textsIn(p.amazon, f, waitSeconds)
  for (const t of texts) {
    if (t.from && t.id) await takeText(db, sealer, mode, t)
    await textDone(p.amazon, t.handle, f)
  }
  if (texts.length) await drain(db, sealer, f)
  return texts.length
}
