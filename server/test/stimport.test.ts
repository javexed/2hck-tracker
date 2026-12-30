// The IT page's import from ScoutsTracker, with a stand-in for the browser: who may run it, what the
// page is told while it runs, a refused PIN tried again, nothing written before "load", and the tidy-up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ImportState } from 'shared'
import type { Copier } from '../src/import/copy.js'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const dir = join(mkdtempSync(join(tmpdir(), 'st-import-test-')), 'copy')
const seen: { section: string; email: string; pin: string }[] = []
let closed = 0
// A copy with one patrol in it, so loading has something to write.
const fake: Copier = {
  async copy(section, creds, to, say) {
    seen.push({ section, email: creds.email, pin: creds.pin })
    say('signing in to ScoutsTracker')
    if (section === 'cubs' && creds.pin !== '2222') return { status: 'pin' }
    if (section === 'rovers') return { status: 'no-pin' }
    await mkdir(to, { recursive: true })
    await writeFile(`${to}/tables.json`, JSON.stringify(section === 'scouts' ? { Patrols: { 7: { patrolid: 7, name: 'Otters' } } } : { Patrols: { 8: { patrolid: 8, name: 'Lair One' } } }))
    await writeFile(`${to}/members-decrypted.json`, '{}')
    await writeFile(`${to}/globals.json`, '{}')
    return { status: 'copied', line: '0 members, 0 events' }
  },
  async close() { closed++ },
}
const url = '/api/it/import/scoutstracker'
const state = async () => (await t.as('it@example.com', 'GET', url)).json() as ImportState
async function settled() {
  for (let i = 0; i < 100; i++) {
    const s = await state()
    if (s.stage !== 'copying' && s.stage !== 'loading') return s
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('the import did not settle')
}
const start = { email: 'scouter@example.com', password: 'a password', pin: '1111', acceptTerms: true as const, sections: ['scouts', 'cubs', 'rovers'] }

beforeAll(async () => {
  t = await setup('stimport', { importer: { enabled: true, dir, copier: async () => fake } })
  await t.person('it@example.com', 'leader', ['it'])
  await t.person('admin@example.com', 'leader', ['administer', 'basic'])
  await t.person('mum@example.com', 'parent')
})
afterAll(async () => t?.close())

describe('the import from ScoutsTracker', () => {
  it('is for IT only', async () => {
    for (const who of ['admin@example.com', 'mum@example.com']) {
      expect((await t.as(who, 'GET', url)).statusCode).toBe(403)
      expect((await t.as(who, 'POST', url, start)).statusCode).toBe(403)
      expect((await t.as(who, 'POST', `${url}/load`)).statusCode).toBe(403)
    }
    expect(await state()).toMatchObject({ enabled: true, stage: 'idle', sections: [] })
    expect(seen).toEqual([])
  })

  it('refuses a sign-in that could not be one', async () => {
    expect((await t.as('it@example.com', 'POST', url, { ...start, pin: 'abc' })).statusCode).toBe(400)
    expect((await t.as('it@example.com', 'POST', url, { ...start, sections: [] })).statusCode).toBe(400)
    // ScoutsTracker's terms have to be accepted by the person, not assumed.
    expect((await t.as('it@example.com', 'POST', url, { ...start, acceptTerms: false })).statusCode).toBe(400)
    expect((await t.as('it@example.com', 'POST', url, { ...start, acceptTerms: undefined })).statusCode).toBe(400)
    expect((await t.as('it@example.com', 'POST', url, { ...start, sections: ['kittens'] })).statusCode).toBe(400)
  })

  it('copies each section in turn, says how each went, and writes nothing yet', async () => {
    const begun = await t.as('it@example.com', 'POST', url, start)
    expect(begun.statusCode).toBe(202)
    expect(begun.json()).toMatchObject({ stage: 'copying', startedBy: 'it' })
    expect((await t.as('it@example.com', 'POST', url, start)).statusCode).toBe(409)
    const s = await settled()
    expect(s.stage).toBe('ready')
    // In the tracker's own order of sections, whatever order they were asked for in.
    expect(s.sections.map((x) => `${x.key} ${x.status}`)).toEqual(['cubs pin', 'scouts copied', 'rovers no-pin'])
    expect(s.canRetry).toBe(true)
    expect(s.preview).toMatchObject([{ section: 'Scouts' }])
    expect(s.preview![0]!.counts.length).toBeGreaterThan(0)
    expect(await t.db.selectFrom('patrol').select('id').where('name', '=', 'Otters').execute()).toEqual([])
    expect(JSON.stringify(s)).not.toContain('a password')
    expect(JSON.stringify(s)).not.toContain('1111')
  })

  it('tries a section again with its own PIN', async () => {
    expect((await t.as('it@example.com', 'POST', `${url}/retry`, { section: 'scouts', pin: '2222' })).statusCode).toBe(409)
    expect((await t.as('it@example.com', 'POST', `${url}/retry`, { section: 'cubs', pin: '2222' })).statusCode).toBe(202)
    const s = await settled()
    expect(s.sections.map((x) => `${x.key} ${x.status}`)).toEqual(['cubs copied', 'scouts copied', 'rovers no-pin'])
    expect(s.canRetry).toBe(false)
    expect(s.preview!.map((p) => p.section)).toEqual(['Cubs', 'Scouts'])
    expect(seen.at(-1)).toEqual({ section: 'cubs', email: 'scouter@example.com', pin: '2222' })
    // The sign-in is not needed any more: the browser is closed.
    expect(closed).toBe(1)
  })

  it('loads on the word, then leaves no copy behind', async () => {
    expect((await t.as('it@example.com', 'POST', url, start)).statusCode).toBe(409)
    expect((await t.as('it@example.com', 'POST', `${url}/load`)).statusCode).toBe(202)
    const s = await settled()
    expect(s).toMatchObject({ stage: 'done', preview: null, problem: '' })
    expect(s.result!.map((r) => r.section)).toEqual(['Cubs', 'Scouts'])
    expect(s.sections.filter((x) => x.status === 'loaded').map((x) => x.key)).toEqual(['cubs', 'scouts'])
    expect((await t.db.selectFrom('patrol').select('name').where('name', 'in', ['Otters', 'Lair One']).orderBy('name').execute()).map((p) => p.name)).toEqual(['Lair One', 'Otters'])
    expect(existsSync(dir)).toBe(false)
    expect((await t.as('it@example.com', 'POST', `${url}/load`)).statusCode).toBe(409)
    const audits = (await t.db.selectFrom('audit').select(['action', 'detail']).where('action', 'like', 'scoutstracker import%').orderBy('id').execute())
    expect(audits.map((a) => a.action)).toEqual(['scoutstracker import started', 'scoutstracker import loaded'])
    expect(JSON.stringify(audits)).not.toContain('a password')
  })

  it('can be thrown away before loading, and says so when nothing could be copied', async () => {
    await t.as('it@example.com', 'POST', url, { ...start, sections: ['scouts'] })
    expect((await settled()).stage).toBe('ready')
    expect((await t.as('it@example.com', 'DELETE', url)).json()).toMatchObject({ stage: 'idle', sections: [] })
    expect(existsSync(dir)).toBe(false)
    await t.as('it@example.com', 'POST', url, { ...start, sections: ['rovers'] })
    expect(await settled()).toMatchObject({ stage: 'failed', problem: 'Nothing could be copied from ScoutsTracker.' })
  })

  it('is not there when the server has it switched off', async () => {
    const off = await setup('stimport_off')
    await off.person('it@example.com', 'leader', ['it'])
    expect((await off.as('it@example.com', 'GET', url)).json()).toMatchObject({ enabled: false })
    expect((await off.as('it@example.com', 'POST', url, start)).statusCode).toBe(404)
    await off.close()
  })
})
