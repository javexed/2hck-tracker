// The testers' checklist: each tester ticks what they have tried; those who manage sign-ins see everyone's.
// Kept against the person really signed in, also while they look at the pages as a stand-in.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { Demo, Problem, TryIt, type Me } from 'shared'
import type { Database } from '../db.js'
import { has } from '../rules.js'
import { demoIds, readyDemo, resetDemo } from '../demo.js'

export function tryItRoutes(db: Kysely<Database>, demo = false): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    // Only where the demo is on (the preview copy): on the real tracker its steps would write to real records.
    const tests = (me: Me | null | undefined): me is Me => demo && !!me && (has(me, 'tester') || has(me, 'administer'))
    async function all(me: Me) {
      const rows = await db.selectFrom('try_step').innerJoin('person', 'person.id', 'try_step.person_id').select(['try_step.person_id', 'person.name', 'try_step.step', 'try_step.note', 'try_step.done_at']).orderBy('person.name').orderBy('try_step.done_at').execute()
      const shape = (r: (typeof rows)[number]) => ({ step: r.step, note: r.note, on: r.done_at.toISOString() })
      const others = new Map<number, { name: string; steps: ReturnType<typeof shape>[] }>()
      if (has(me, 'administer')) for (const r of rows) if (r.person_id !== me.id) others.set(r.person_id, { name: r.name, steps: [...(others.get(r.person_id)?.steps ?? []), shape(r)] })
      return { mine: rows.filter((r) => r.person_id === me.id).map(shape), others: [...others.values()] }
    }
    // Whether this person may use the Try it page. (Its steps were once ticked off; what was ticked is still listed.)
    app.get('/api/try-it', { schema: { response: { 200: TryIt, 403: Problem } } }, async (req, reply) => (tests(req.realMe) ? all(req.realMe) : reply.code(403).send({ error: 'not allowed' })))
    // The demo (the preview copy only): where its made-up things are, and putting them back as they started.
    app.get('/api/demo', { schema: { response: { 200: Demo } } }, async (req) => (demo ? { on: true, mayReset: tests(req.realMe), ...(await demoIds(db)), ...(tests(req.realMe) ? {} : { youth: null, family: null }) } : { on: false, mayReset: false, meeting: null, camp: null, thread: null, proposal: null, youth: null, family: null, sheet: null, adults: null, offers: null }))
    // Before a step is tried: whatever is missing is made, so there is always something to try it on.
    app.post('/api/demo/ready', { schema: { response: { 200: Demo, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!demo) return reply.code(404).send({ error: 'not found' })
      if (!tests(req.realMe)) return reply.code(403).send({ error: 'not allowed' })
      return { on: true, mayReset: true, ...(await readyDemo(db)) }
    })
    app.post('/api/demo/reset', { schema: { response: { 200: Demo, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!demo) return reply.code(404).send({ error: 'not found' })
      if (!tests(req.realMe)) return reply.code(403).send({ error: 'not allowed' })
      return { on: true, mayReset: true, ...(await resetDemo(db)) }
    })
  }
}
