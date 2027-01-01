// Messages from leaders (with "messages") to the troop by email and text, and
// each person's choice of how to be reached. A message to a scout always goes
// to the scout's parents as well. Until IT has set up and switched on a
// provider, nothing leaves: every delivery is recorded as "held", so what would
// have gone can be read. In test mode everything goes to the test centre only.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { type Me, MemberList, MemberListInput, MessageTemplate, MessageTemplateInput, AUDIENCE_LABELS, ContactChoice, ContactChoiceInput, MessageDetail, MessageInput, MessagePreview, MessageSummary, MessagingState, Audience, Problem, type SmsChoice } from 'shared'
import type { Database } from '../db.js'
import { nextDigest, queuePush, quietUntil } from '../push.js'
import { eventIcs, icsName } from '../ics.js'
import type { Sealer } from '../crypto.js'
import { approves } from 'shared'
import { audit, has, inSection, sectionOf, sendsMessages, writesTo } from '../rules.js'
import { emailOut, switchedOn } from '../sender.js'
import { startAsks, takesAnswers } from '../incoming.js'

/** A North American number as +1XXXXXXXXXX, or null when it is not one. */
export function phoneOf(typed: string): string | null {
  const digits = typed.replace(/\D/g, '')
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  return /^[2-9]\d{9}$/.test(ten) ? `+1${ten}` : null
}
export const pretty = (e164: string) => `${e164.slice(2, 5)}-${e164.slice(5, 8)}-${e164.slice(8)}`
export const maskEmail = (email: string) => { const at = email.lastIndexOf('@'); return at < 1 ? email : `${email[0]}•••${email.slice(at)}` }
/** An email as it goes out: the message, who sent it, whom it is about, and how to answer. */
export const emailBody = (body: string, from: string, about: string, as = 'for the Scouter team') => `${body}\n\n—\n${from}, ${as}${about ? `\nAbout: ${about}` : ''}\nReply to this email to reach the Scouter team.`
export const maskPhone = (e164: string) => `•••-•••-${e164.slice(-4)}`

interface Recipient { email: string; about: string[]; aboutIds: number[]; sms: SmsChoice; phone: string | null; reminders: 'on' | 'email' | 'off'; digest: boolean; quiet: boolean }

/** What sends a message, for the pages and for the tracker's own reminders. */
export function messenger(db: Kysely<Database>, sealer: Sealer, mode: 'off' | 'test' = 'off', publicUrl = '', kick: () => void = () => {}) {
  /** The members an audience names, and what to call it. */
  async function membersOf(a: Audience, section: number): Promise<{ label: string; members: { id: number; name: string; kind: string }[]; everyone: { id: number; name: string }[] } | string> {
    let q = db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind']).where('status', '=', 'active').orderBy('last_name').orderBy('first_name')
    let label = AUDIENCE_LABELS[a.kind]
    // "Everyone", "families" and "leaders" are those of the section in view; the Group's audiences reach across sections.
    if (a.kind === 'everyone') q = q.where('kind', 'in', ['youth', 'leader']).where(inSection(db, section))
    else if (a.kind === 'families') q = q.where('kind', '=', 'youth').where(inSection(db, section))
    else if (a.kind === 'leaders') q = q.where('kind', '=', 'leader').where(inSection(db, section))
    else if (a.kind === 'group' || a.kind === 'scouters') {
      // The commissioner and the committee are on the roster as "other", tied to their sign-in.
      const group = db.selectFrom('person').select('member_id').where('role', 'in', ['commissioner', 'committee']).where('active', '=', true).where('member_id', 'is not', null)
      q = q.where((eb) => eb.or([eb('id', 'in', group as never), ...(a.kind === 'scouters' ? [eb('kind', '=', 'leader')] : [])]))
    }
    else if (a.kind === 'patrol') {
      const patrol = a.patrolId ? await db.selectFrom('patrol').select('name').where('id', '=', a.patrolId).where('section_id', '=', section).executeTakeFirst() : undefined
      if (!patrol) return 'Choose a patrol.'
      q = q.where('patrol_id', '=', a.patrolId!)
      label = `${patrol.name} patrol`
    } else if (a.kind === 'event_going' || a.kind === 'event_unanswered') {
      const event = a.eventId ? await db.selectFrom('event').select(['title', 'leaders_only', 'adults_only', 'sections']).where('id', '=', a.eventId).executeTakeFirst() : undefined
      if (!event) return 'Choose an event.'
      const answered = db.selectFrom('event_signup').select('member_id').where('event_id', '=', a.eventId!)
      if (a.kind === 'event_going') {
        q = q.where('id', 'in', answered.where('answer', '=', 'yes'))
        label = `Going to ${event.title}`
      } else {
        // Who was expected to answer: the youth, or for a leaders-only event the leaders, the commissioner and the committee.
        // For an event for adults: the section's families (reached through their youth) and its adults.
        const group = db.selectFrom('person').select('member_id').where('role', 'in', ['commissioner', 'committee']).where('active', '=', true).where('member_id', 'is not', null)
        // The youth asked are those of the sections the event is for.
        q = (event.leaders_only ? q.where((eb) => eb.or([eb('kind', '=', 'leader'), eb('id', 'in', group as never)])) : (event.adults_only ? q : q.where('kind', '=', 'youth')).where(inSection(db, event.sections.length ? event.sections : [section]))).where('id', 'not in', answered)
        label = `Not yet answered for ${event.title}`
      }
    } else if (a.kind === 'list') {
      const list = a.listId ? await db.selectFrom('member_list').select('name').where('id', '=', a.listId).where('section_id', '=', section).executeTakeFirst() : undefined
      if (!list) return 'Choose a list.'
      q = q.where('id', 'in', db.selectFrom('member_list_member').select('member_id').where('list_id', '=', a.listId!))
      label = list.name
    } else {
      if (!a.memberIds?.length) return 'Choose at least one person.'
      // Chosen people: the youth of the section in view; leaders and other adults of any, since they write to each other.
      q = q.where('id', 'in', a.memberIds).where((eb) => eb.or([eb('kind', '!=', 'youth'), inSection(db, section)(eb)]))
    }
    const rows = await q.execute()
    const all = rows.map((m) => ({ id: m.id, name: `${m.first_name} ${m.last_name}`.trim(), kind: m.kind }))
    // Anyone left out of this one message.
    const except = new Set(a.exceptIds ?? [])
    const members = all.filter((m) => !except.has(m.id))
    if (a.kind === 'members') label = members.length <= 3 ? members.map((m) => m.name).join(', ') : `${members.length} chosen people`
    else if (members.length < all.length) label = `${label} (${all.length - members.length} left out)`
    return { label, members, everyone: all.map(({ id, name }) => ({ id, name })) }
  }

  /**
   * Every address the members are reached at. A youth's parents are always included.
   * adultsEvent: the message invites to an event for adults. A youth's own addresses are then left out (their parents
   * are who is asked), and so is any adult who has already answered for themself.
   */
  async function recipients(members: { id: number; name: string; kind: string }[], adultsEvent: number | null = null) {
    const ids = members.map((m) => m.id)
    const byEmail = new Map<string, Set<string>>()
    const idsOf = new Map<string, Set<number>>()
    const reached = new Set<number>()
    /** Youth with an adult (a parent or guardian) reached along with them. */
    const withAdult = new Set<number>()
    if (ids.length) {
      const nameOf = new Map(members.map((m) => [m.id, m.name]))
      const youth = new Set(members.filter((m) => m.kind === 'youth').map((m) => m.id))
      const own = await db.selectFrom('member_email').select(['member_id', 'email']).where('member_id', 'in', ids).execute()
      const parents = youth.size ? await db.selectFrom('member_viewer').select(['member_id', 'email']).where('member_id', 'in', [...youth]).execute() : []
      const signIns = await db.selectFrom('person').select(['member_id', 'email']).where('member_id', 'in', ids).where('active', '=', true).where('email', 'not like', '%@test.invalid').execute()
      const answered = new Set<string>()
      if (adultsEvent) {
        const said = db.selectFrom('event_signup').select('member_id').where('event_id', '=', adultsEvent)
        for (const r of await db.selectFrom('person').select('email').where('member_id', 'in', said).execute()) answered.add(r.email)
        for (const r of await db.selectFrom('member_email').select('email').where('member_id', 'in', said).execute()) answered.add(r.email)
      }
      const youthOwn = adultsEvent ? new Set([...own, ...signIns].filter((r) => r.member_id !== null && youth.has(r.member_id)).map((r) => r.email)) : new Set<string>()
      for (const r of [...own, ...parents, ...signIns]) {
        if (r.member_id === null || answered.has(r.email)) continue
        // A parent who is reached at the same address as their youth still counts: only the youth's own are left out.
        if (youthOwn.has(r.email) && !parents.some((p) => p.email === r.email)) continue
        byEmail.set(r.email, (byEmail.get(r.email) ?? new Set()).add(nameOf.get(r.member_id)!))
        idsOf.set(r.email, (idsOf.get(r.email) ?? new Set()).add(r.member_id))
        reached.add(r.member_id)
      }
      for (const p of parents) if (![...own, ...signIns].some((o) => o.member_id === p.member_id && o.email === p.email)) withAdult.add(p.member_id)
    }
    const emails = [...byEmail.keys()]
    const prefs = emails.length ? await db.selectFrom('contact_preference').selectAll().where('email', 'in', emails).execute() : []
    const prefOf = new Map(prefs.map((p) => [p.email, p]))
    const list: Recipient[] = emails.sort().map((email) => {
      const p = prefOf.get(email)
      return { email, about: [...byEmail.get(email)!].sort(), aboutIds: [...idsOf.get(email)!], sms: p?.phone ? p.sms : 'none', phone: p?.phone ? sealer.open<string>(p.phone) : null, reminders: p?.reminders ?? 'on', digest: p?.digest ?? false, quiet: p?.quiet ?? true }
    })
    // Two-Scouter rule: a youth reached with no parent or guardian alongside would be written to alone.
    return { list, unreachable: members.filter((m) => !reached.has(m.id)).map((m) => m.name), alone: members.filter((m) => m.kind === 'youth' && reached.has(m.id) && !withAdult.has(m.id)).map((m) => m.name) }
  }
  const texted = (r: Recipient, urgent: boolean) => r.sms === 'all' || (urgent && r.sms === 'urgent')

  /** Sends a message: from a person, or (me null) from the tracker itself. */
  async function send(by: { me: Me | null; name: string; as?: string; reminder?: boolean }, b: MessageInput, section: number): Promise<{ id: number } | { error: string }> {
    const found = await membersOf(b.audience, section)
    if (typeof found === 'string') return { error: found }
    const adultsEvent = b.inviteEventId && (await db.selectFrom('event').select('adults_only').where('id', '=', b.inviteEventId).executeTakeFirst())?.adults_only ? b.inviteEventId : null
    const { list: everyone, alone } = await recipients(found.members, adultsEvent)
    // A reminder the tracker sends by itself goes as each person chose under "How to reach me": not at all, or by email only.
    const list = by.reminder ? everyone.filter((r) => r.reminders !== 'off').map((r) => (r.reminders === 'email' ? { ...r, sms: 'none' as const } : r)) : everyone
    if (!list.length) return { error: 'Nobody in that group has an address on file.' }
    const smsText = b.smsText.trim()
    // An invitation: answer links (they open the event, signed in, and record the answer) and the calendar file.
    const invited = b.inviteEventId ? await db.selectFrom('event').selectAll().where('id', '=', b.inviteEventId).executeTakeFirst() : undefined
    if (b.inviteEventId && !invited) return { error: 'no such event' }
    // An event for leaders only is never announced to youth or their families.
    if (invited?.leaders_only && found.members.some((m) => m.kind === 'youth')) return { error: 'That event is for leaders only: send the invitation to leaders, the commissioner and the committee, not to youth.' }
    const page = invited ? `${publicUrl}/events/${invited.id}` : ''
    const links = invited ? `\n\nAre you coming?\nYes: ${page}?answer=yes\nMaybe: ${page}?answer=maybe\nNo: ${page}?answer=no` : ''
    const file = invited ? { attachment_name: icsName(invited.title), attachment: eventIcs(invited, publicUrl.replace(/^https?:\/\//, ''), page) } : {}
    // Each channel really sends only when IT has switched it on; otherwise it is held.
    // An invitation is texted even with no text version written: the question on its own.
    const asking = !!invited && takesAnswers(invited)
    const via = b.channels ?? 'both'
    if (via === 'sms' && !((smsText || asking) && list.some((r) => texted(r, b.urgent)))) return { error: smsText || asking ? 'Nobody in that group takes texts.' : 'Write the text to send.' }
    const on = await switchedOn(db, mode)
    const statusOf = (channel: 'email' | 'sms') => (mode === 'test' ? ('test' as const) : on[channel] ? ('queued' as const) : ('held' as const))
    // Texts and phone notifications sent late wait for the morning, and an email may wait for the day's digest,
    // as each person chose. Urgent messages never wait.
    const now = new Date()
    const morning = b.urgent ? null : quietUntil(now)
    const waits = (r: Recipient, channel: 'email' | 'sms') => (b.urgent ? {} : channel === 'email' ? (r.digest ? { not_before: nextDigest(now), digest: true } : {}) : r.quiet && morning ? { not_before: morning } : {})
    const recipientOf = new Map(list.map((r) => [r.email, r]))
    const id = await db.transaction().execute(async (tx) => {
      const m = await tx.insertInto('message').values({
        subject: b.subject.trim(), body: b.body.trim(), sms_text: smsText, urgent: b.urgent,
        audience: JSON.stringify(b.audience), audience_label: found.label, sent_by: by.me?.id ?? null, sent_by_name: by.name, invite_event_id: invited?.id ?? null,
      }).returning('id').executeTakeFirstOrThrow()
      const rows = list.flatMap((r) => [
        ...(via !== 'sms' ? [{ message_id: m.id, channel: 'email' as const, email: r.email, about: r.about.join(', '), status: statusOf('email') }] : []),
        ...(via !== 'email' && (smsText || asking) && texted(r, b.urgent) ? [{ message_id: m.id, channel: 'sms' as const, email: r.email, about: r.about.join(', '), status: statusOf('sms') }] : []),
      ])
      await tx.insertInto('message_delivery').values(rows).execute()
      // Exactly what each address gets: read in the test centre in test mode, handed to the sender otherwise.
      const out = rows.filter((r) => r.status !== 'held')
      // An invitation by text asks about each member, one at a time: the first question ends the text.
      const asks = new Map<string, string>()
      if (invited)
        for (const r of out.filter((x) => x.channel === 'sms'))
          asks.set(r.email, await startAsks(tx, r.email, list.find((x) => x.email === r.email)!.aboutIds, invited, m.id))
      if (out.length) await tx.insertInto('wire').values(out.map((r) => r.channel === 'email'
        ? { ...waits(recipientOf.get(r.email)!, 'email'), status: r.status as 'test' | 'queued', direction: 'out' as const, channel: r.channel, email: r.email, about: r.about, subject: `${b.urgent ? 'URGENT: ' : ''}${b.subject.trim()}`, body: emailBody(b.body.trim() + links, by.name, r.about, by.as), message_id: m.id, ...file }
        : { ...waits(recipientOf.get(r.email)!, 'sms'), status: r.status as 'test' | 'queued', direction: 'out' as const, channel: r.channel, email: r.email, about: r.about, subject: '', body: [smsText, asks.get(r.email)].filter(Boolean).join('\n\n') || b.subject.trim(), message_id: m.id })).execute()
      return m.id
    })
    // A notification on the phones of those who switched them on: the subject and a first line, opening the event or the tracker.
    if (via !== 'sms') await queuePush(db, list.map((r) => ({ email: r.email, quiet: r.quiet })), { title: `${b.urgent ? 'URGENT: ' : ''}${b.subject.trim()}`, body: `${by.name}: ${b.body.trim().replace(/\s+/g, ' ')}`, url: invited ? `/events/${invited.id}` : '/' }, mode, b.urgent, now)
    // A Scouter never writes to a youth alone: with no parent on file, the section's other Scouters get a copy.
    if (by.me && !by.reminder && alone.length && via !== 'sms') {
      const others = await db.selectFrom('person').innerJoin('member', 'member.id', 'person.member_id').select('person.email')
        .where('person.role', '=', 'leader').where('person.active', '=', true).where('person.id', '<>', by.me.id).where(inSection(db, section)).execute()
      await emailOut(db, mode, others.map((o) => o.email), `Copy: ${b.subject.trim()}`, `${by.name} sent this to ${alone.join(', ')}, who ${alone.length === 1 ? 'has' : 'have'} no parent or guardian address on file. You are copied so that no Scouter writes to a youth alone.\n\n${b.body.trim()}`)
    }
    await audit(db, by.me, 'message sent', { message: id, audience: found.label, addresses: list.length, held: mode !== 'test' && !on.email && !on.sms })
    kick()
    return { id }
  }
  return { membersOf, recipients, texted, send }
}
export type Messenger = ReturnType<typeof messenger>

export function messageRoutes(db: Kysely<Database>, sealer: Sealer, mode: 'off' | 'test' = 'off', publicUrl = '', kick: () => void = () => {}): FastifyPluginAsync {
  const { membersOf, recipients, texted, send } = messenger(db, sealer, mode, publicUrl, kick)
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }

    // Saved lists and templates, shared by everyone who sends messages.
    const lists = async (section: number) => {
      const members = await db.selectFrom('member_list_member').selectAll().execute()
      return (await db.selectFrom('member_list').select(['id', 'name']).where('section_id', '=', section).orderBy('name').execute()).map((l) => ({ id: l.id, name: l.name, memberIds: members.filter((m) => m.list_id === l.id).map((m) => m.member_id) }))
    }
    app.get('/api/lists', { schema: { response: { 200: Type.Array(MemberList), 403: Problem } } }, async (req, reply) => (sendsMessages(req.me!) ? lists(sectionOf(req.me!)) : reply.code(403).send(no)))
    // Saving under a name already used replaces that list.
    app.post('/api/lists', { schema: { body: MemberListInput, response: { 200: Type.Array(MemberList), 403: Problem } } }, async (req, reply) => {
      if (!sendsMessages(req.me!)) return reply.code(403).send(no)
      const name = req.body.name.trim()
      const known = (await db.selectFrom('member').select('id').where('id', 'in', req.body.memberIds).execute()).map((m) => m.id)
      await db.transaction().execute(async (tx) => {
        const { id } = await tx.insertInto('member_list').values({ name, section_id: sectionOf(req.me!) }).onConflict((oc) => oc.columns(['section_id', 'name']).doUpdateSet({ name })).returning('id').executeTakeFirstOrThrow()
        await tx.deleteFrom('member_list_member').where('list_id', '=', id).execute()
        if (known.length) await tx.insertInto('member_list_member').values(known.map((member_id) => ({ list_id: id, member_id }))).execute()
      })
      await audit(db, req.me!, 'list saved', { name, people: known.length })
      return lists(sectionOf(req.me!))
    })
    app.delete('/api/lists/:id', { schema: { params: Id, response: { 200: Type.Array(MemberList), 403: Problem } } }, async (req, reply) => {
      if (!sendsMessages(req.me!)) return reply.code(403).send(no)
      await db.deleteFrom('member_list').where('id', '=', req.params.id).where('section_id', '=', sectionOf(req.me!)).execute()
      return lists(sectionOf(req.me!))
    })
    const templates = async () => (await db.selectFrom('message_template').selectAll().orderBy('name').execute()).map((t) => ({ id: t.id, name: t.name, subject: t.subject, body: t.body, smsText: t.sms_text }))
    app.get('/api/templates', { schema: { response: { 200: Type.Array(MessageTemplate), 403: Problem } } }, async (req, reply) => (sendsMessages(req.me!) ? templates() : reply.code(403).send(no)))
    app.post('/api/templates', { schema: { body: MessageTemplateInput, response: { 200: Type.Array(MessageTemplate), 403: Problem } } }, async (req, reply) => {
      if (!sendsMessages(req.me!)) return reply.code(403).send(no)
      const set = { subject: req.body.subject.trim(), body: req.body.body.trim(), sms_text: req.body.smsText.trim(), updated_at: new Date() }
      await db.insertInto('message_template').values({ name: req.body.name.trim(), ...set }).onConflict((oc) => oc.column('name').doUpdateSet(set)).execute()
      return templates()
    })
    app.delete('/api/templates/:id', { schema: { params: Id, response: { 200: Type.Array(MessageTemplate), 403: Problem } } }, async (req, reply) => {
      if (!sendsMessages(req.me!)) return reply.code(403).send(no)
      await db.deleteFrom('message_template').where('id', '=', req.params.id).execute()
      return templates()
    })

    app.get('/api/messaging', { schema: { response: { 200: MessagingState } } }, async () => {
      const on = await switchedOn(db, mode)
      return { sending: on.email || on.sms, test: mode === 'test', ...on }
    })

    // How I want to be reached: anyone signed in, for their own address.
    app.get('/api/contact', { schema: { response: { 200: ContactChoice } } }, async (req) => {
      const p = await db.selectFrom('contact_preference').selectAll().where('email', '=', req.me!.email).executeTakeFirst()
      return { email: req.me!.email, sms: p?.sms ?? 'none', phone: p?.phone ? pretty(sealer.open<string>(p.phone)) : '', reminders: p?.reminders ?? 'on', digest: p?.digest ?? false, quiet: p?.quiet ?? true }
    })
    app.put('/api/contact', { schema: { body: ContactChoiceInput, response: { 200: ContactChoice, 400: Problem } } }, async (req, reply) => {
      const { sms } = req.body
      const phone = req.body.phone.trim() ? phoneOf(req.body.phone) : null
      if (req.body.phone.trim() && !phone) return reply.code(400).send({ error: 'That does not look like a mobile number: use ten digits, like 905-555-0123.' })
      if (sms !== 'none' && !phone) return reply.code(400).send({ error: 'Texts need a mobile number.' })
      const before = await db.selectFrom('contact_preference').select(['sms', 'consent_at', 'reminders', 'digest', 'quiet']).where('email', '=', req.me!.email).executeTakeFirst()
      // Choosing texts is the consent to get them; it is dated when first given, and cleared when withdrawn.
      const consent_at = sms === 'none' ? null : before && before.sms !== 'none' && before.consent_at ? before.consent_at : new Date()
      const reminders = req.body.reminders ?? before?.reminders ?? 'on'
      const digest = req.body.digest ?? before?.digest ?? false
      const quiet = req.body.quiet ?? before?.quiet ?? true
      const values = { sms, reminders, digest, quiet, phone: phone ? sealer.seal(phone) : null, consent_at, updated_at: new Date() }
      await db.insertInto('contact_preference').values({ email: req.me!.email, ...values }).onConflict((oc) => oc.column('email').doUpdateSet(values)).execute()
      await audit(db, req.me!, 'contact choice changed', { sms, reminders, digest, quiet })
      return { email: req.me!.email, sms, phone: phone ? pretty(phone) : '', reminders, digest, quiet }
    })

    app.post('/api/messages/preview', { schema: { body: Audience, response: { 200: MessagePreview, 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!writesTo(req.me!, req.body.kind)) return reply.code(403).send(no)
      const found = await membersOf(req.body, sectionOf(req.me!))
      if (typeof found === 'string') return reply.code(400).send({ error: found })
      const { list, unreachable, alone } = await recipients(found.members)
      return {
        label: found.label, people: found.members.length, emails: list.length,
        texts: list.filter((r) => texted(r, false)).length, textsIfUrgent: list.filter((r) => texted(r, true)).length, unreachable, alone, everyone: found.everyone,
      }
    })

    app.post('/api/messages', { schema: { body: MessageInput, response: { 201: Type.Object({ id: Type.Integer() }), 400: Problem, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      const b = req.body
      if (!writesTo(me, b.audience.kind)) return reply.code(403).send(no)
      const as = me.role === 'commissioner' ? 'Group Commissioner' : me.role === 'committee' ? 'Group Committee' : undefined
      const sent = await send({ me, name: me.name, as }, b, sectionOf(me))
      return 'error' in sent ? reply.code(400).send(sent) : reply.code(201).send(sent)
    })

    // The commissioner and the committee see what they sent themselves; leaders with "messages" see everything.
    const reads = (me: { id: number; role: string; permissions: string[] }) => sendsMessages(me as never) || approves(me.role as never)
    const summaries = async (ids?: number[], by?: number) => {
      let q = db.selectFrom('message').selectAll().orderBy('created_at', 'desc').limit(200)
      if (by) q = q.where('sent_by', '=', by)
      if (ids) q = q.where('id', 'in', ids)
      const messages = await q.execute()
      if (!messages.length) return []
      const counts = await db.selectFrom('message_delivery').select(['message_id', 'channel', 'status']).select((eb) => eb.fn.countAll<string>().as('n'))
        .where('message_id', 'in', messages.map((m) => m.id)).groupBy(['message_id', 'channel', 'status']).execute()
      return messages.map((m) => {
        const mine = counts.filter((c) => c.message_id === m.id)
        const n = (channel: string) => mine.filter((c) => c.channel === channel).reduce((sum, c) => sum + Number(c.n), 0)
        return {
          row: m, id: m.id, subject: m.subject, audienceLabel: m.audience_label, urgent: m.urgent, sentAt: m.created_at.toISOString(), sentBy: m.sent_by_name,
          emails: n('email'), texts: n('sms'), held: mine.length > 0 && mine.every((c) => c.status === 'held'),
        }
      })
    }

    app.get('/api/messages', { schema: { response: { 200: Type.Array(MessageSummary), 403: Problem } } }, async (req, reply) => {
      if (!reads(req.me!)) return reply.code(403).send(no)
      return summaries(undefined, sendsMessages(req.me!) ? undefined : req.me!.id)
    })

    app.get('/api/messages/:id', { schema: { params: Id, response: { 200: MessageDetail, 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!reads(me)) return reply.code(403).send(no)
      const [m] = await summaries([req.params.id], sendsMessages(me) ? undefined : me.id)
      if (!m) return reply.code(404).send({ error: 'no such message' })
      const rows = await db.selectFrom('message_delivery').selectAll().where('message_id', '=', m.id).orderBy('about').orderBy('email').orderBy('channel').execute()
      // Addresses in full only for leaders who may see private details; otherwise enough to recognise them.
      const full = has(me, 'private')
      const phones = new Map<string, string>()
      const texted = [...new Set(rows.filter((r) => r.channel === 'sms').map((r) => r.email))]
      if (texted.length)
        for (const p of await db.selectFrom('contact_preference').select(['email', 'phone']).where('email', 'in', texted).execute())
          if (p.phone) phones.set(p.email, sealer.open<string>(p.phone))
      const to = (r: (typeof rows)[number]) => {
        if (r.channel === 'email') return full ? r.email : maskEmail(r.email)
        const phone = phones.get(r.email)
        return phone ? (full ? pretty(phone) : maskPhone(phone)) : 'number removed'
      }
      return { ...m, body: m.row.body, smsText: m.row.sms_text, deliveries: rows.map((r) => ({ channel: r.channel, to: to(r), about: r.about, status: r.status, detail: r.detail })) }
    })
  }
}
