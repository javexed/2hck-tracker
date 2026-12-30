// The sign-in rules.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../src/migrate.js'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
beforeAll(async () => {
  t = await setup('signin')
  await t.person('leader@example.com', 'leader', ['badges', 'schedule'])
  await t.db.insertInto('person').values({ email: 'gone@example.com', name: 'Left', role: 'parent', active: false }).execute()
})
afterAll(async () => t?.close())

const sign = (...a: Parameters<typeof t.sign>) => t.sign(...a)
const me = async (token?: string) => t.app.inject({ method: 'GET', url: '/api/me', headers: token ? { 'cf-access-jwt-assertion': token } : {} })

describe('signing in', () => {
  it('lets the health check through without a sign-in', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' })
    expect(res.json()).toEqual({ ok: true, database: true })
  })
  it('refuses a request without a sign-in', async () => {
    expect((await me()).statusCode).toBe(401)
  })
  it('refuses a token for another application, another team, or out of date', async () => {
    expect((await me(await sign({ email: 'leader@example.com' }, { aud: 'other' }))).statusCode).toBe(401)
    expect((await me(await sign({ email: 'leader@example.com' }, { iss: 'https://evil.cloudflareaccess.com' }))).statusCode).toBe(401)
    expect((await me(await sign({ email: 'leader@example.com' }, { exp: '-1m' }))).statusCode).toBe(401)
  })
  it('refuses someone signed in who is not on the troop\'s list, or no longer active', async () => {
    const res = await me(await sign({ email: 'stranger@example.com' }))
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toMatch(/not on the list/)
    expect((await me(await sign({ email: 'gone@example.com' }))).statusCode).toBe(403)
  })
  it('knows a leader, and what they may do, whatever the case of their address', async () => {
    const res = await me(await sign({ email: 'Leader@Example.com' }))
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ email: 'leader@example.com', role: 'leader' })
    // A Senior Scouter has all six.
    expect(res.json().permissions.sort()).toEqual(['badges', 'basic', 'messages', 'money', 'private', 'schedule', 'senior'])
  })
})

describe('migrations', () => {
  it('run once: a second run does nothing', async () => {
    expect(await migrate(t.db)).toEqual([])
  })
  it('sends protective headers, and refuses a change that another site made the browser send', async () => {
    const page = await t.as('leader@example.com', 'GET', '/api/me')
    expect(page.headers['content-security-policy']).toContain("default-src 'self'")
    expect(page.headers['x-content-type-options']).toBe('nosniff')
    expect(page.headers['strict-transport-security']).toContain('max-age')
    const from = (headers: Record<string, string>) => t.as('leader@example.com', 'PUT', '/api/contact', { sms: 'none', phone: '' }, headers)
    expect((await from({ origin: 'https://evil.example.net', host: 'tracker.example.com' })).statusCode).toBe(403)
    expect((await from({ origin: 'null', host: 'tracker.example.com' })).statusCode).toBe(403)
    expect((await from({ 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403)
    expect((await from({ origin: 'https://tracker.example.com', host: 'tracker.example.com' })).statusCode).toBe(200)
    expect((await from({ origin: 'https://tracker.example.com', host: 'app:3000' })).statusCode).toBe(200)
    expect((await from({ origin: 'http://localhost:5173', host: 'localhost:5173' })).statusCode).toBe(200)
    expect((await from({})).statusCode).toBe(200)
  })
})
