// Notifications on this phone or browser: anyone signed in, for their own address, as themselves.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { Problem, PushState, PushSubscribeInput } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit } from '../rules.js'
import { pushKeys, queuePush } from '../push.js'

const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|web\.push\.apple\.com)$/
export function pushRoutes(db: Kysely<Database>, sealer: Sealer, mode: 'off' | 'test', kick: () => void): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const standIn = { error: 'Notifications are set as yourself, not as a stand-in.' }
    const state = async (email: string) => ({
      key: (await pushKeys(db, sealer)).publicKey,
      devices: Number((await db.selectFrom('push_subscription').select((eb) => eb.fn.countAll<string>().as('n')).where('email', '=', email).executeTakeFirstOrThrow()).n),
    })
    app.get('/api/push', { schema: { response: { 200: PushState } } }, async (req) => state(req.me!.email))

    app.post('/api/push', { schema: { body: PushSubscribeInput, response: { 200: PushState, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (me.id !== req.realMe?.id) return reply.code(403).send(standIn)
      // Only the browsers' own push services: the server sends to this address, so it is never one of anyone's choosing.
      if (!PUSH_HOSTS.test(new URL(req.body.endpoint).hostname)) return reply.code(403).send({ error: 'That is not a push service this tracker sends to.' })
      const values = { email: me.email, keys: sealer.seal(req.body.keys), device: (req.body.device ?? '').trim() }
      // A device belongs to whoever switched notifications on in it last.
      await db.insertInto('push_subscription').values({ endpoint: req.body.endpoint, ...values }).onConflict((oc) => oc.column('endpoint').doUpdateSet(values)).execute()
      await audit(db, me, 'notifications switched on for a device', {})
      return state(me.email)
    })

    app.post('/api/push/remove', { schema: { body: Type.Object({ endpoint: Type.String({ maxLength: 1000 }) }), response: { 200: PushState } } }, async (req) => {
      await db.deleteFrom('push_subscription').where('endpoint', '=', req.body.endpoint).where('email', '=', req.me!.email).execute()
      return state(req.me!.email)
    })

    app.post('/api/push/test', { schema: { response: { 200: PushState, 400: Problem, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (me.id !== req.realMe?.id) return reply.code(403).send(standIn)
      const n = await queuePush(db, [{ email: me.email, quiet: false }], { title: 'Notifications are working', body: 'This is a test from the tracker.', url: '/contact' }, mode, true)
      if (!n) return reply.code(400).send({ error: 'No device has notifications switched on for you yet.' })
      kick()
      return state(me.email)
    })
  }
}
