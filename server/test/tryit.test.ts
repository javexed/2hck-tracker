// Try it: only on the demo, and only for testers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
beforeAll(async () => {
  t = await setup('tryit', { viewAs: true, demo: true, messaging: 'test' })
  await t.person('admin@example.com', 'leader', ['administer'])
  await t.person('kev@example.com', 'committee', ['tester'])
  await t.person('helper@example.com', 'leader')
})
afterAll(async () => t?.close())

describe('try it', () => {
  it('is not there on the real tracker', async () => {
    const real = await setup('tryitreal')
    await real.person('kev@example.com', 'committee', ['tester'])
    expect((await real.as('kev@example.com', 'GET', '/api/try-it')).statusCode).toBe(403)
    expect((await real.as('kev@example.com', 'POST', '/api/demo/ready')).statusCode).toBe(404)
    await real.close()
  })
  it('is for testers, who alone are told which family the demo is about', async () => {
    expect((await t.as('helper@example.com', 'GET', '/api/try-it')).statusCode).toBe(403)
    expect((await t.as('kev@example.com', 'GET', '/api/try-it')).json()).toEqual({ mine: [], others: [] })
    const seen = (await t.as('helper@example.com', 'GET', '/api/demo')).json()
    expect([seen.on, seen.mayReset, seen.youth, seen.family]).toEqual([true, false, null, null])
  })
})
