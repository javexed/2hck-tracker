// A public demo: no sign-in in front, a made-up group, every role through the switcher, settings for looking only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { keepDemo } from '../src/demo.js'
import { makeDemoTroop } from '../src/demotroop.js'
import { loadConfig } from '../src/config.js'

let t: Awaited<ReturnType<typeof setup>>
const visit = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, headers: Record<string, string> = {}) => t.app.inject({ method, url, headers, ...(payload ? { payload } : {}) })
beforeAll(async () => {
  t = await setup('publicdemo', { demo: true, publicDemo: true, viewAs: true, messaging: 'test' })
  expect(await makeDemoTroop(t.db, t.seal)).toBe(true)
  await keepDemo(t.db)
})
afterAll(async () => t?.close())

describe('a public demo', () => {
  it('is refused beside real records, and needs no sign-in service', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', DATA_KEY: 'x', PUBLIC_DEMO: 'on' })).toThrow(/made-up group only/)
    expect(() => loadConfig({ DATABASE_URL: 'x', DATA_KEY: 'x', PUBLIC_DEMO: 'on', DEMO: 'on' })).toThrow(/MESSAGING=test/)
    expect(loadConfig({ DATABASE_URL: 'x', DATA_KEY: 'x', PUBLIC_DEMO: 'on', DEMO: 'on', MESSAGING: 'test' })).toMatchObject({ publicDemo: true, viewAs: true, messaging: 'test' })
  })
  it('makes its group once only', async () => {
    expect(await makeDemoTroop(t.db, t.seal)).toBe(false)
  })
  it('lets anyone in as the visitor, who sees the group and the things to try', async () => {
    const me = (await visit('GET', '/api/me')).json()
    expect(me).toMatchObject({ role: 'leader' })
    expect((await visit('GET', '/api/members', undefined, { 'x-section': '3' })).json().length).toBeGreaterThan(10)
    expect((await visit('GET', '/api/badges', undefined, { 'x-section': '3' })).statusCode).toBe(200)
    const demo = (await visit('GET', '/api/demo')).json()
    expect(demo).toMatchObject({ on: true })
    expect(demo.meeting && demo.camp && demo.sheet).toBeTruthy()
  })
  it('offers each role in the switcher, and a parent sees only their own', async () => {
    const list = (await visit('GET', '/api/view-as', undefined, { 'x-section': '3' })).json()
    const names = (list.personas ?? list).map((p: { name: string }) => p.name)
    expect(names).toEqual(expect.arrayContaining(['Senior Scouter', 'Scouter', 'Group Commissioner', 'Parent', 'Youth']))
    const parent = (list.personas ?? list).find((p: { name: string }) => p.name === 'Parent')
    const kids = (await visit('GET', '/api/members', undefined, { 'x-view-as': parent.key })).json()
    expect(kids.length).toBeGreaterThan(0)
    expect(kids.length).toBeLessThan(5)
  })
  it('shows the IT settings and refuses to change them', async () => {
    expect((await visit('GET', '/api/it/sending')).statusCode).toBe(200)
    const no = await visit('PUT', '/api/it/sending/twilio', { accountSid: 'AC1', authToken: 'x', from: '+15555550100' })
    expect(no.statusCode).toBe(403)
    expect(no.json().error).toMatch(/demo/)
    expect((await visit('POST', '/api/push', { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'a', auth: 'b' } })).statusCode).toBe(403)
  })
})
