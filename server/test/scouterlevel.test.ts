// Two levels of leader: a Senior Scouter has everything a leader has; a Scouter has what IT setup chooses.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const perms = async (who: string) => (await t.as(who, 'GET', '/api/me')).json().permissions as string[]
beforeAll(async () => {
  t = await setup('scouterlevel')
  await t.person('senior@example.com', 'leader', ['it'])
  const id = await t.person('scouter@example.com', 'leader')
  await t.db.deleteFrom('permission').where('person_id', '=', id).execute()
})
afterAll(async () => t?.close())

describe('leader levels', () => {
  it('a Senior Scouter has all of a leader\'s; a Scouter the roster and badges to start with', async () => {
    expect(await perms('senior@example.com')).toEqual(expect.arrayContaining(['basic', 'private', 'money', 'schedule', 'badges', 'messages', 'senior']))
    expect((await perms('scouter@example.com')).sort()).toEqual(['badges', 'basic'])
  })
  it('a Scouter sees names, not details or money, does not plan events or write to everyone, and still reads the inbox', async () => {
    const as = (method: 'GET' | 'POST', url: string, body?: unknown) => t.as('scouter@example.com', method, url, body).then((r) => r.statusCode)
    expect(await as('GET', '/api/members')).toBe(200)
    expect(await as('GET', '/api/patrols/board')).toBe(200)
    expect(await as('GET', '/api/threads')).toBe(200)
    expect(await as('GET', '/api/fees')).toBe(403)
    expect(await as('GET', '/api/it/scouter')).toBe(403)
  })
  it('IT setup chooses what a Scouter may do, and only from the leader\'s own set', async () => {
    expect((await t.as('scouter@example.com', 'PUT', '/api/it/scouter', { permissions: ['money'] })).statusCode).toBe(403)
    const set = await t.as('senior@example.com', 'PUT', '/api/it/scouter', { permissions: ['schedule', 'administer', 'it'] })
    expect(set.json()).toEqual({ permissions: ['schedule'] })
    expect((await perms('scouter@example.com')).sort()).toEqual(['basic', 'schedule'])
    expect((await t.as('senior@example.com', 'PUT', '/api/it/scouter', { permissions: [] })).json()).toEqual({ permissions: [] })
    expect(await perms('scouter@example.com')).toEqual(['basic'])
    // The senior is unchanged by it.
    expect(await perms('senior@example.com')).toEqual(expect.arrayContaining(['money', 'schedule']))
  })
})
