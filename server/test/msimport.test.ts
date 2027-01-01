// The IT page's import from MyScouts, with a stand-in for the browser: who may run it, what would
// change shown before anything is written, MyScouts deciding registration and training while contact
// details stay, people in one system only listed, and a scan kept for review without loading.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MyScoutsState } from 'shared'
import type { MsCopier } from '../src/import/myscouts-copy.js'
import { parseCsv } from '../src/import/myscouts.js'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
const dir = join(mkdtempSync(join(tmpdir(), 'ms-import-test-')), 'myscouts')
const seen: { name: string; which: string }[] = []
const LISTING = `Organization,Member_Type,Member_Number,First_Name,Last_name,Member_Status,RenewedNextYear,Scouting_Role,Email_Address,Primary_Org_Flag,ScoutingYear
1st Example A Troop,Participant,100001,Ada,Birch,Active,Yes,Scout,ada.family@example.com,Yes,2026-2027
1st Example A Troop,Participant,100002,Ben,"Cedar, Jr",Pending,No,Scout,other@example.com,Yes,2026-2027
1st Example A Troop,Participant,100003,Cy,Dogwood,Active,Yes,Scout,,Yes,2026-2027
1st Example A Troop,Volunteer,200001,Lee,Elm,Active,Yes,Troop Scouter,lee@example.com,Yes,2026-2027
`
const TRAINING = `ind_first_name,ind_last_name,z01_course_name,z01_course_code,z03_completion_date,z03_completed_flag,z03_results,z03_expiration_date,cst_recno
Lee,Elm,Respect in Sport ,RIS,11/02/2023,1,Completed,11/02/2028,200001
Lee,Elm,Respect in Sport ,RIS,01/05/2018,1,Completed,01/05/2023,200001
Lee,Elm,Other Experience - Intermediate First Aid,TOE/SFA,03/01/2020,1,Completed,03/01/2023,200001
Lee,Elm,Other Experience - Avalanche Skills,TOE/AST,06/24/2024,1,Passed,06/24/2027,200001
Lee,Elm,WBI Troop Module 2,WB1mod2/S,02/02/2019,1,Completed,,200001
Lee,Elm,*Child and Youth Safety Training,ELTMS1/A-CYS,,,,,200001
Nobody,Known,Respect in Sport ,RIS,11/02/2023,1,Completed,11/02/2028,999999
`
const fake: MsCopier = {
  async copy(creds, to, which, tell) {
    seen.push({ name: creds.name, which })
    tell.say('signing in to MyScouts')
    if (creds.name === 'wrong') return { status: 'signin', says: 'Sorry, unrecognized username or password.' }
    await mkdir(to, { recursive: true })
    const reports = []
    for (const [name, text] of [['MembershipListing', LISTING], ['TrainingReport', TRAINING], ...(which === 'all' ? [['Report_Compliance', 'a,b\n1,2\n']] : [])] as [string, string][]) {
      await writeFile(`${to}/${name}.csv`, text)
      const p = parseCsv(text)
      const r = { name, ok: true, line: `${p.rows.length} rows`, rows: p.rows.length, columns: p.columns, options: ['org_cst_key (select-one)'] }
      reports.push(r); tell.report(r)
    }
    return { status: 'copied', reports, orgs: ['1st Example A Troop'] }
  },
  async close() {},
}
const url = '/api/it/import/myscouts'
const state = async () => (await t.as('it@example.com', 'GET', url)).json() as MyScoutsState
async function settled() {
  for (let i = 0; i < 100; i++) {
    const s = await state()
    if (s.stage !== 'copying' && s.stage !== 'loading') return s
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('the import did not settle')
}
const start = { name: 'scouter', password: 'a password', mode: 'check' }
const n = (s: MyScoutsState['preview'], what: string) => s?.counts.find((c) => c.what === what)?.n ?? 0
const ids: Record<string, number> = {}

beforeAll(async () => {
  t = await setup('msimport', { msImporter: { enabled: true, dir, copier: async () => fake } })
  await t.person('it@example.com', 'leader', ['it'])
  await t.person('admin@example.com', 'leader', ['administer', 'basic'])
  const member = async (first_name: string, last_name: string, kind: 'youth' | 'leader', membership_number: string | null) => {
    const m = await t.db.insertInto('member').values({ first_name, last_name, kind, role: kind === 'youth' ? 'scout' : 'scouter', membership_number, st_id: null, patrol_id: null, birthdate: null, joined_on: null, left_on: null, scouting_since: null, private_details: null, st_person_id: null, registration_status: null, registration_year: null, renewed_next_year: null }).returning('id').executeTakeFirstOrThrow()
    await t.db.insertInto('member_section').values({ member_id: m.id, section_id: 3, role: kind === 'youth' ? 'scout' : 'scouter', status: first_name === 'ben' ? 'withdrawn' : 'active' }).execute()
    ids[first_name] = m.id
  }
  await member('Ada', 'Birch', 'youth', '0100001')
  await member('ben', 'Cedar, Jr', 'youth', null) // found by name, whatever its capitals
  await member('Dee', 'Fir', 'youth', null) // in the tracker only
  await member('Lee', 'Elm', 'leader', 'old-7') // a number from somewhere else: MyScouts' replaces it
  await t.db.insertInto('member_email').values([{ member_id: ids.Ada!, email: 'ada.family@example.com' }, { member_id: ids.ben!, email: 'cedar@example.com' }]).execute()
  const q = async (short: string, name: string, term_years: number) => (await t.db.insertInto('qualification').values({ short, name, term_years }).returning('id').executeTakeFirstOrThrow()).id
  ids.RIS = await q('RIS', 'Respect in Sport', 5); ids.SFA = await q('SFA', 'Standard First Aid', 3); await q('CYS', 'Child and Youth Safety', 0)
  // The tracker already has a newer first aid date than MyScouts does.
  await t.db.insertInto('member_qualification').values({ member_id: ids.Lee!, qualification_id: ids.SFA, expires_on: '2027-05-01' }).execute()
})
afterAll(async () => t?.close())

describe('the import from MyScouts', () => {
  it('reads CSV as MyScouts writes it', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi""\nthere"\r\n\r\n1,\r\n')).toEqual({ columns: ['a', 'b'], rows: [{ a: 'x, y', b: 'say "hi"\nthere' }, { a: '1', b: '' }] })
  })

  it('is for IT only', async () => {
    expect((await t.as('admin@example.com', 'GET', url)).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'POST', url, start)).statusCode).toBe(403)
    expect((await t.as('admin@example.com', 'POST', `${url}/load`)).statusCode).toBe(403)
    expect((await t.as('it@example.com', 'POST', url, { ...start, mode: 'everything' })).statusCode).toBe(400)
    expect(await state()).toMatchObject({ enabled: true, stage: 'idle', scans: [] })
    expect(seen).toEqual([])
  })

  it('says so when MyScouts refuses the sign-in', async () => {
    expect((await t.as('it@example.com', 'POST', url, { ...start, name: 'wrong' })).statusCode).toBe(202)
    const s = await settled()
    expect(s.stage).toBe('failed')
    expect(s.problem).toContain('did not accept that user name and password')
    expect(JSON.stringify(s)).not.toContain('a password')
  })

  it('shows what would change and writes nothing yet', async () => {
    expect((await t.as('it@example.com', 'POST', url, start)).statusCode).toBe(202)
    const s = await settled()
    expect(s).toMatchObject({ stage: 'ready', mode: 'check', orgs: ['1st Example A Troop'] })
    expect(s.reports.map((r) => r.name)).toEqual(['MembershipListing', 'TrainingReport'])
    expect(seen.at(-1)).toEqual({ name: 'scouter', which: 'needed' })
    expect(n(s.preview, 'registration updated')).toBe(3)
    expect(n(s.preview, 'membership numbers filled in (matched by name)')).toBe(1)
    expect(n(s.preview, 'membership numbers corrected (matched by name)')).toBe(1)
    const list = (what: string) => s.preview!.lists.find((l) => l.what.startsWith(what))?.names
    expect(list('In MyScouts, not found')).toEqual(['Cy Dogwood (Scout)'])
    expect(list('Active in the tracker, not on')).toEqual(['Dee Fir'])
    expect(list('Email in MyScouts')).toEqual(['Ben Cedar, Jr'])
    expect(list('Registration is "Pending"')).toEqual(['Ben Cedar, Jr'])
    expect(list('On the MyScouts list, not active')).toEqual(['Ben Cedar, Jr'])
    expect(list('Courses not brought over')).toEqual(['WBI Troop Module 2 [WB1mod2/S]'])
    expect(list('Training for someone not found')).toEqual(['Nobody Known'])
    expect(await t.db.selectFrom('member').select('id').where('registration_seen_on', 'is not', null).execute()).toEqual([])
    expect(await t.db.selectFrom('member_qualification').selectAll().where('source', '=', 'myscouts').execute()).toEqual([])
    expect(JSON.stringify(s)).not.toContain('a password')
  })

  it('loads it: MyScouts decides registration and training, contact details stay', async () => {
    expect((await t.as('it@example.com', 'POST', `${url}/load`)).statusCode).toBe(202)
    const s = await settled()
    expect(s.stage).toBe('done')
    expect(n(s.result, 'registration updated')).toBe(3)
    const ben = await t.db.selectFrom('member').selectAll().where('id', '=', ids.ben!).executeTakeFirstOrThrow()
    expect(ben).toMatchObject({ first_name: 'ben', membership_number: '100002', registration_status: 'Pending', registration_year: '2026-2027', renewed_next_year: false })
    expect((await t.db.selectFrom('member_email').select('email').where('member_id', '=', ids.ben!).execute()).map((e) => e.email)).toEqual(['cedar@example.com'])
    const held = await t.db.selectFrom('member_qualification').innerJoin('qualification', 'qualification.id', 'qualification_id').select(['short', 'expires_on', 'source', 'category']).where('member_id', '=', ids.Lee!).orderBy('short').execute()
    // The newer of the two Respect in Sport records; the tracker's later first aid date kept; avalanche skills given a type of its own.
    expect(held).toEqual([
      { short: 'AST', expires_on: '2027-06-24', source: 'myscouts', category: 'MyScouts' },
      { short: 'RIS', expires_on: '2028-11-02', source: 'myscouts', category: '' },
      { short: 'SFA', expires_on: '2027-05-01', source: 'tracker', category: '' },
    ])
    expect(existsSync(`${dir}/run`)).toBe(false)
    const view = (await t.as('admin@example.com', 'GET', `/api/members/${ids.Ada}`)).json()
    expect(view.registration).toMatchObject({ status: 'Active', year: '2026-2027', renewedNextYear: true })
  })

  it('changes nothing the second time', async () => {
    await t.as('it@example.com', 'POST', url, start)
    const s = await settled()
    expect(n(s.preview, 'registration updated')).toBe(0)
    expect(n(s.preview, 'registration unchanged')).toBe(3)
    expect(n(s.preview, 'qualifications recorded') + n(s.preview, 'qualifications updated') + n(s.preview, 'qualification types added')).toBe(0)
    expect((await t.as('it@example.com', 'DELETE', url)).json()).toMatchObject({ stage: 'idle' })
    expect(existsSync(`${dir}/run`)).toBe(false)
  })

  it('keeps a scan for review, with every report, and loads nothing from it', async () => {
    await t.db.updateTable('member').set({ registration_status: 'Changed by hand' }).where('id', '=', ids.Ada!).execute()
    expect((await t.as('it@example.com', 'POST', url, { ...start, mode: 'scan' })).statusCode).toBe(202)
    const s = await settled()
    expect(s.stage).toBe('saved')
    expect(seen.at(-1)).toEqual({ name: 'scouter', which: 'all' })
    expect(s.scans).toHaveLength(1)
    expect(s.scans[0]).toMatchObject({ by: 'it', reports: 3 })
    const kept = `${dir}/scans/${s.scans[0]!.id}`
    expect(existsSync(`${kept}/Report_Compliance.csv`)).toBe(true)
    const saved = JSON.parse(readFileSync(`${kept}/scan.json`, 'utf8'))
    expect(saved.reports[0].columns).toContain('Member_Number')
    expect(saved.wouldChange.counts.length).toBeGreaterThan(0)
    expect(readFileSync(`${kept}/scan.json`, 'utf8')).not.toContain('a password')
    expect((await t.as('it@example.com', 'POST', `${url}/load`)).statusCode).toBe(409)
    expect((await t.db.selectFrom('member').select('registration_status').where('id', '=', ids.Ada!).executeTakeFirstOrThrow()).registration_status).toBe('Changed by hand')
    expect((await t.as('admin@example.com', 'DELETE', `${url}/scans/${s.scans[0]!.id}`)).statusCode).toBe(403)
    expect((await t.as('it@example.com', 'DELETE', `${url}/scans/${s.scans[0]!.id}`)).json().scans).toEqual([])
    expect(existsSync(kept)).toBe(false)
  })

  it('keeps the differences for someone to settle, and remembers each answer', async () => {
    await t.as('it@example.com', 'POST', url, start)
    await settled()
    await t.as('it@example.com', 'POST', `${url}/load`)
    let s = await settled()
    expect(s.decisions.map((d) => [d.kind, d.name, d.section])).toEqual([['myscouts_only', 'Cy Dogwood', 'Scouts'], ['not_active', 'Ben Cedar, Jr', 'Scouts'], ['status', 'Ben Cedar, Jr', 'Scouts'], ['tracker_only', 'Dee Fir', 'Scouts']])
    const id = (name: string) => s.decisions.find((d) => d.name === name)!.id
    const decide = (name: string, action: string, who = 'it@example.com') => t.as(who, 'POST', `${url}/decisions/${id(name)}`, { action })
    expect((await decide('Dee Fir', 'inactive', 'admin@example.com')).statusCode).toBe(403)
    expect((await decide('Dee Fir', 'add')).statusCode).toBe(400)
    expect((await decide('Dee Fir', 'inactive')).statusCode).toBe(200)
    expect(await t.db.selectFrom('member').select(['status']).where('id', '=', ids.Dee!).executeTakeFirstOrThrow()).toEqual({ status: 'withdrawn' })
    expect((await t.db.selectFrom('member_section').select('status').where('member_id', '=', ids.Dee!).executeTakeFirstOrThrow()).status).toBe('withdrawn')
    expect((await decide('Cy Dogwood', 'add')).statusCode).toBe(200)
    const cy = await t.db.selectFrom('member').selectAll().where('first_name', '=', 'Cy').executeTakeFirstOrThrow()
    expect(cy).toMatchObject({ last_name: 'Dogwood', kind: 'youth', membership_number: '100003', section_id: 3, status: 'active', registration_status: 'Active' })
    // Two questions about Ben: not active in that section here, and a registration MyScouts does not show as active.
    s = (await decide('Ben Cedar, Jr', 'leave')).json()
    expect(s.decisions.map((d) => d.kind)).toEqual(['status'])
    s = (await decide('Ben Cedar, Jr', 'leave')).json()
    expect(s.decisions).toEqual([])
    // The next load asks about none of them again: two are no longer differences, one was left on purpose.
    await t.as('it@example.com', 'POST', url, start)
    await settled()
    await t.as('it@example.com', 'POST', `${url}/load`)
    s = await settled()
    expect(s.decisions).toEqual([])
    expect(await t.db.selectFrom('member').select('id').where('first_name', '=', 'Cy').execute()).toHaveLength(1)
    // The IT page's summary of imports.
    expect((await t.as('admin@example.com', 'GET', '/api/it/imports')).statusCode).toBe(403)
    const sum = (await t.as('it@example.com', 'GET', '/api/it/imports')).json()
    expect(sum).toMatchObject({ scoutsTrackerLoadedAt: null, toDecide: 0 })
    expect(new Date(sum.myScoutsLoadedAt).getTime()).toBeGreaterThan(Date.now() - 60_000)
  })
})

describe('the daily update from MyScouts', () => {
  const run = `${url}/saved/run`
  it('keeps a sign-in only when asked and only once MyScouts has accepted it, sealed', async () => {
    expect((await state()).saved).toEqual([])
    await t.as('it@example.com', 'DELETE', url)
    await t.as('it@example.com', 'POST', url, { ...start, name: 'wrong', keep: true })
    expect((await settled()).saved).toEqual([])
    await t.as('it@example.com', 'POST', url, { ...start, keep: true })
    let s = await settled()
    expect(s.saved).toMatchObject([{ name: 'sc…', lastOk: null, paused: false }])
    expect(s.saved[0]!.savedBy).toBeTruthy()
    const row = await t.db.selectFrom('myscouts_login').selectAll().executeTakeFirstOrThrow()
    expect(row.secret.toString('utf8')).not.toContain('a password')
    expect(row.secret.toString('utf8')).not.toContain('scouter')
    expect(JSON.stringify(s)).not.toContain('a password')
    // The same user name again replaces what is kept.
    await t.as('it@example.com', 'DELETE', url)
    await t.as('it@example.com', 'POST', url, { ...start, password: 'a newer one', keep: true })
    s = await settled()
    expect(s.saved).toHaveLength(1)
    await t.as('it@example.com', 'DELETE', url)
  })
  it('signs in with it and loads, without anyone at the page', async () => {
    expect((await t.as('admin@example.com', 'POST', run)).statusCode).toBe(403)
    await t.db.updateTable('member').set({ registration_status: 'stale' }).where('id', '=', ids.Ada!).execute()
    const before = seen.length
    expect((await t.as('it@example.com', 'POST', run)).statusCode).toBe(202)
    const s = await settled()
    expect(s.stage).toBe('done')
    expect(seen.slice(before)).toEqual([{ name: 'scouter', which: 'needed' }])
    expect(s.saved[0]).toMatchObject({ lastOk: true, paused: false })
    expect(s.saved[0]!.lastSays).toContain('1st Example A Troop')
    expect((await t.db.selectFrom('member').select('registration_status').where('id', '=', ids.Ada!).executeTakeFirstOrThrow()).registration_status).toBe('Active')
    expect(existsSync(join(dir, 'run'))).toBe(false)
  })
  it('stops using a sign-in MyScouts refuses, until it is saved anew', async () => {
    await t.db.updateTable('myscouts_login').set({ secret: t.seal.seal({ name: 'wrong', password: 'x' }) }).execute()
    expect((await t.as('it@example.com', 'POST', run)).statusCode).toBe(202)
    const s = await settled()
    expect(s.stage).toBe('failed')
    expect(s.saved[0]).toMatchObject({ lastOk: false, paused: true })
    const before = seen.length
    expect((await t.as('it@example.com', 'POST', run)).statusCode).toBe(409)
    expect(seen.length).toBe(before)
    const id = s.saved[0]!.id
    expect((await t.as('admin@example.com', 'DELETE', `${url}/saved/${id}`)).statusCode).toBe(403)
    expect((await t.as('it@example.com', 'DELETE', `${url}/saved/${id}`)).json().saved).toEqual([])
  })
})
