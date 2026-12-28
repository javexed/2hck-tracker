// The test centre (MESSAGING=test): every email and text the tracker would
// send, in full, and made-up replies to see what it does with them. Nothing
// here leaves the tracker. For people with "administer".
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { Problem, WireItem, WireReply } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit, has } from '../rules.js'
import { maskEmail, maskPhone, pretty } from './messages.js'
import { notify } from './inbox.js'
import { answerByText } from '../incoming.js'

export function testCentreRoutes(db: Kysely<Database>, sealer: Sealer): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const Id = Type.Object({ id: Type.Integer({ minimum: 1 }) })
    const no = { error: 'not allowed' }

    app.get('/api/test-centre', { schema: { response: { 200: Type.Array(WireItem), 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!has(me, 'administer')) return reply.code(403).send(no)
      const rows = await db.selectFrom('wire').selectAll().where('channel', 'in', ['email', 'sms']).orderBy('at', 'desc').orderBy('id', 'desc').limit(500).execute()
      const full = has(me, 'private')
      const texted = [...new Set(rows.filter((r) => r.channel === 'sms').map((r) => r.email))]
      const phones = new Map<string, string>()
      if (texted.length)
        for (const p of await db.selectFrom('contact_preference').select(['email', 'phone']).where('email', 'in', texted).execute())
          if (p.phone) phones.set(p.email, sealer.open<string>(p.phone))
      const who = (r: (typeof rows)[number]) => {
        if (r.channel === 'email') return full ? r.email : maskEmail(r.email)
        const phone = phones.get(r.email)
        return phone ? (full ? pretty(phone) : maskPhone(phone)) : 'number removed'
      }
      return rows.map((r) => ({ id: r.id, direction: r.direction, channel: r.channel, who: who(r), about: r.about, subject: r.subject, body: r.body, at: r.at.toISOString(), messageId: r.message_id, threadId: r.thread_id, replyTo: r.reply_to, attachmentName: r.attachment_name, attachment: r.attachment }))
    })

    // A made-up reply from whoever received an item: what would happen if they answered.
    app.post('/api/test-centre/:id/reply', { schema: { params: Id, body: WireReply, response: { 200: Type.Object({ did: Type.String(), threadId: Type.Union([Type.Null(), Type.Integer()]) }), 403: Problem, 404: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!has(me, 'administer')) return reply.code(403).send(no)
      const item = await db.selectFrom('wire').selectAll().where('id', '=', req.params.id).where('direction', '=', 'out').executeTakeFirst()
      if (!item) return reply.code(404).send({ error: 'no such item' })
      const body = req.body.body.trim()
      const base = { channel: item.channel, email: item.email, about: item.about, message_id: item.message_id, thread_id: item.thread_id }
      await db.insertInto('wire').values({ ...base, direction: 'in', subject: item.channel === 'email' && item.subject ? `Re: ${item.subject.replace(/^Re: /, '')}` : '', body, reply_to: item.id }).execute()
      await audit(db, me, 'test centre: made-up reply', { item: item.id })

      // A text saying STOP ends texts for that person.
      if (item.channel === 'sms' && /^\s*(stop|arr[eê]t|unsubscribe)\s*$/i.test(body)) {
        await db.updateTable('contact_preference').set({ sms: 'none', updated_at: new Date() }).where('email', '=', item.email).execute()
        await db.insertInto('wire').values({ ...base, direction: 'out', body: 'You will get no more texts from us. You can turn them on again in the tracker.' }).execute()
        return { did: 'Texts are now off for this person.', threadId: null }
      }

      // YES, NO or MAYBE answers the question last asked of them by text.
      if (item.channel === 'sms') {
        const answered = await answerByText(db, 'test', [item.email], body)
        if (answered) return { did: answered.did, threadId: null }
      }

      const person = await db.selectFrom('person').select(['id', 'name', 'role']).where('email', '=', item.email).where('active', '=', true).executeTakeFirst()
      const author = person?.name ?? (item.about ? `Family of ${item.about}` : item.email)
      const existing = item.thread_id ? await db.selectFrom('thread').selectAll().where('id', '=', item.thread_id).executeTakeFirst() : undefined
      if (existing) {
        // A leader answering a family's conversation answers as the team.
        const isTeam = !!person && person.role === 'leader' && existing.started_by_email !== item.email
          && !!(await db.selectFrom('permission').select('permission').where('person_id', '=', person.id).where('permission', '=', 'messages').executeTakeFirst())
        await db.insertInto('thread_message').values({ thread_id: existing.id, from_team: isTeam, person_id: person?.id ?? null, author, body }).execute()
        const now = await db.updateTable('thread').set({ status: isTeam ? 'answered' : 'waiting', updated_at: new Date() }).where('id', '=', existing.id).returningAll().executeTakeFirstOrThrow()
        await notify(db, 'test', now, { fromTeam: isTeam, author, authorEmail: item.email, body })
        return { did: isTeam ? 'Added to the conversation as the team\'s answer.' : 'Added to the conversation in the Inbox.', threadId: existing.id }
      }
      // An answer to a message from the troop starts a conversation with the team.
      const t = await db.insertInto('thread').values({ subject: item.subject ? `Re: ${item.subject}` : 'Reply to a text', started_by: person?.id ?? null, started_by_name: author, started_by_email: item.email }).returningAll().executeTakeFirstOrThrow()
      await db.insertInto('thread_message').values({ thread_id: t.id, from_team: false, person_id: person?.id ?? null, author, body }).execute()
      await db.updateTable('wire').set({ thread_id: t.id }).where('email', '=', item.email).where('reply_to', '=', item.id).execute()
      await notify(db, 'test', t, { fromTeam: false, author, authorEmail: item.email, body })
      return { did: 'Started a conversation in the Inbox.', threadId: t.id }
    })

    app.delete('/api/test-centre', { schema: { response: { 204: Type.Null(), 403: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'administer')) return reply.code(403).send(no)
      await db.deleteFrom('wire').execute()
      // ?all=1: the messages and conversations made while testing go too.
      if ((req.query as { all?: string }).all === '1') {
        await db.deleteFrom('thread').execute()
        await db.deleteFrom('message').execute()
        await audit(db, req.me!, 'test centre: messages and conversations deleted')
      }
      return reply.code(204).send(null)
    })
  }
}
