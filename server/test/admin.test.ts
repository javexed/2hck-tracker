// The change log, the whole-group export, service pins and the incident report.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inflateRawSync } from 'node:zlib'
import { setup } from './helpers.js'
import { csv, zip } from '../src/zip.js'

let t: Awaited<ReturnType<typeof setup>>
let ana: number
/** Reads a ZIP made by zip(): the names and texts. */
function unzip(buf: Buffer) {
  const out: Record<string, string> = {}
  let at = 0
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const size = buf.readUInt32LE(at + 18), nameLen = buf.readUInt16LE(at + 26)
    const name = buf.subarray(at + 30, at + 30 + nameLen).toString('utf8')
    out[name] = inflateRawSync(buf.subarray(at + 30 + nameLen, at + 30 + nameLen + size)).toString('utf8')
    at += 30 + nameLen + size
  }
  return out
}
beforeAll(async () => {
  t = await setup('admin')
  await t.person('it@example.com', 'leader', ['it'])
  await t.person('itp@example.com', 'leader', ['it', 'private'])
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'private', 'badges'])
  await t.person('helper@example.com', 'leader', ['basic'])
  // Every leader sees private details and signs off badges; these two, not being leaders, have only what is ticked.
  await t.person('itc@example.com', 'committee', ['it'])
  await t.person('roster@example.com', 'committee', ['basic'])
  await t.person('committee@example.com', 'committee')
  await t.person('gc@example.com', 'commissioner')
  await t.person('parent@example.com', 'parent')
  const m = (await t.as('admin@example.com', 'POST', '/api/members', { firstName: 'Ana', lastName: '=Formula', kind: 'youth', role: 'scout', patrolId: null, status: 'active', birthdate: null, joinedOn: '2022-09-15', leftOn: null, scoutingSince: '2020-09-10', membershipNumber: null, photoConsent: false, emails: [], privateDetails: [{ kind: 'allergies', label: '', value: 'Peanuts' }] })).json()
  ana = m.id
})
afterAll(async () => t?.close())

describe('the change log', () => {
  it('shows who did what to whom, to those who may read it', async () => {
    for (const who of ['helper@example.com', 'parent@example.com']) expect((await t.as(who, 'GET', '/api/changelog')).statusCode).toBe(403)
    for (const who of ['it@example.com', 'gc@example.com', 'committee@example.com']) expect((await t.as(who, 'GET', '/api/changelog')).statusCode).toBe(200)
    const log = (await t.as('admin@example.com', 'GET', '/api/changelog')).json()
    expect(log.entries[0]).toMatchObject({ action: 'member added', about: 'Ana =Formula' })
    expect(log.entries[0].who).toBeTruthy()
    // Looking at private details is logged, and shown only when asked for.
    await t.as('admin@example.com', 'GET', `/api/members/${ana}`)
    expect((await t.as('admin@example.com', 'GET', '/api/changelog')).json().entries.some((e: { action: string }) => e.action === 'private details viewed')).toBe(false)
    expect((await t.as('admin@example.com', 'GET', '/api/changelog?views=true')).json().entries[0].action).toBe('private details viewed')
    expect((await t.as('admin@example.com', 'GET', '/api/changelog?q=nothing-like-this')).json().entries).toEqual([])
    expect((await t.as('admin@example.com', 'GET', `/api/changelog?before=${log.entries.at(-1).id}`)).json().entries).toEqual([])
  })
})

describe('the whole-group export', () => {
  it('writes CSV that a spreadsheet reads safely', () => {
    expect(csv(['a', 'b'], [{ a: 'x, "y"', b: '=1+1' }, { a: null, b: new Date('2026-01-02T03:04:05Z') }])).toBe('\uFEFFa,b\r\n"x, ""y""",\'=1+1\r\n,2026-01-02T03:04:05.000Z\r\n')
    expect(unzip(zip([{ name: 'a.txt', text: 'héllo' }, { name: 'b.csv', text: 'x'.repeat(5000) }]))).toEqual({ 'a.txt': 'héllo', 'b.csv': 'x'.repeat(5000) })
  })
  it('is for IT, with health details only for someone who sees them, and never the secrets', async () => {
    for (const who of ['admin@example.com', 'gc@example.com', 'parent@example.com']) expect((await t.as(who, 'GET', '/api/it/export.zip')).statusCode).toBe(403)
    const res = await t.as('itc@example.com', 'GET', '/api/it/export.zip')
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('application/zip')
    const files = unzip(res.rawPayload)
    expect(files['member.csv']).toContain('Ana')
    expect(files['member.csv']).toContain("'=Formula")
    expect(files['member.csv']).not.toContain('Peanuts')
    expect(files['member.csv']!.split('\r\n')[0]).not.toContain('private_details')
    expect(files['README.txt']).toContain('NOT in this export')
    for (const secret of ['sending_setting.csv', 'push_key.csv', 'myscouts_login.csv', 'push_subscription.csv', 'schema_migration.csv', 'wire.csv']) expect(files[secret]).toBeUndefined()
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['event.csv', 'badge_award.csv', 'payment.csv', 'audit.csv', 'person.csv']))
    const withPrivate = unzip((await t.as('itp@example.com', 'GET', '/api/it/export.zip')).rawPayload)
    expect(withPrivate['member.csv']).toContain('Peanuts')
    expect(withPrivate['README.txt']).toContain('ARE in this export')
    expect((await t.as('admin@example.com', 'GET', '/api/changelog?q=export')).json().entries.map((e: { detail: string }) => e.detail)).toEqual([expect.stringContaining('private: true'), expect.stringContaining('private: false')])
  })
})

describe('service pins', () => {
  it('count whole years in Scouting and remember the pin given', async () => {
    expect((await t.as('parent@example.com', 'GET', '/api/reports/pins')).statusCode).toBe(403)
    const p = (await t.as('roster@example.com', 'GET', '/api/reports/pins')).json()
    const row = p.people.find((x: { memberId: number }) => x.memberId === ana)
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
    const expected = Number(today.slice(0, 4)) - 2020 - (today.slice(5) < '09-10' ? 1 : 0)
    expect(row).toMatchObject({ since: '2020-09-10', years: expected, given: 0, givenOn: null })
    expect(p.may.give).toBe(false)
    expect((await t.as('roster@example.com', 'POST', '/api/reports/pins', { memberId: ana, years: 3 })).statusCode).toBe(403)
    // Any leader gives a pin.
    expect((await t.as('helper@example.com', 'GET', '/api/reports/pins')).json().may.give).toBe(true)
    const after = (await t.as('admin@example.com', 'POST', '/api/reports/pins', { memberId: ana, years: 3 })).json()
    expect(after.people.find((x: { memberId: number }) => x.memberId === ana)).toMatchObject({ given: 3, givenOn: today })
    expect((await t.as('admin@example.com', 'POST', '/api/reports/pins', { memberId: ana, years: 0 })).json().people.find((x: { memberId: number }) => x.memberId === ana).given).toBe(0)
  })
})

describe('the incident report', () => {
  it('is a PDF for the Group Committee only', async () => {
    const made = (await t.as('admin@example.com', 'POST', '/api/incidents', { happenedOn: '2026-10-03', kind: 'injury', title: 'Twisted ankle', what: 'Slipped on the trail.', action: 'Ice and rest.' })).json()
    const id = made.incidents[0].id
    expect(made.may.report).toBe(false)
    for (const who of ['admin@example.com', 'gc@example.com', 'it@example.com']) expect((await t.as(who, 'GET', `/api/incidents/${id}/report.pdf`)).statusCode).toBe(403)
    expect((await t.as('committee@example.com', 'GET', '/api/incidents')).json().may.report).toBe(true)
    const res = await t.as('committee@example.com', 'GET', `/api/incidents/${id}/report.pdf`)
    expect(res.statusCode).toBe(200)
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    expect((await t.as('committee@example.com', 'GET', '/api/incidents/99999/report.pdf')).statusCode).toBe(404)
  })
})
