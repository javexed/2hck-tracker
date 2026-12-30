// Seeing the pages as a stand-in: only with the switch on, only for "administer".
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

describe('view as', () => {
  let t: Awaited<ReturnType<typeof setup>>
  let off: Awaited<ReturnType<typeof setup>>
  let kid: number
  beforeAll(async () => {
    t = await setup('viewas', { viewAs: true })
    off = await setup('viewas_off')
    for (const x of [t, off]) {
      await x.person('admin@example.com', 'leader', ['administer', 'basic'])
      await x.person('helper@example.com', 'leader', ['basic'])
    }
    kid = (await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
    await t.db.insertInto('member_viewer').values({ member_id: kid, email: 'kfamily@example.com' }).execute()
  })
  afterAll(async () => { await t?.close(); await off?.close() })
  const me = async (x: typeof t, email: string, key: string) => (await x.as(email, 'GET', '/api/me', undefined, { 'x-view-as': key })).json()

  it('lists stand-ins for an administrator only', async () => {
    const list = (await t.as('admin@example.com', 'GET', '/api/view-as')).json()
    expect(list.current).toBeNull()
    expect(list.personas.map((p: { key: string }) => p.key).filter((k: string) => !k.startsWith('person:') && !k.startsWith('leader:'))).toEqual(['debug', 'leader', 'leader-basic', 'commissioner', 'committee', 'family:kfamily@example.com', `youth:${kid}`, 'family:kfamily@example.com', `youth:${kid}`])
    expect(list.personas.slice(0, 7).map((p: { name: string; group: string }) => `${p.group}: ${p.name}`)).toEqual(['Roles: Debug: sees everything', 'Roles: Senior Scouter', 'Roles: Scouter', 'Roles: Group Commissioner', 'Roles: Group Committee', 'Roles: Parent', 'Roles: Youth'])
    expect((await t.as('helper@example.com', 'GET', '/api/view-as')).statusCode).toBe(404)
    // Someone given "tester" has the switcher without administering anything.
    const h = await t.db.selectFrom('person').select('id').where('email', '=', 'helper@example.com').executeTakeFirstOrThrow()
    await t.db.insertInto('permission').values({ person_id: h.id, permission: 'tester' }).execute()
    const offered = await t.as('helper@example.com', 'GET', '/api/view-as')
    expect(offered.statusCode).toBe(200)
    // A tester who works in one section may still list any section's people.
    expect(offered.json().sections).toHaveLength(6)
    expect((await t.as('helper@example.com', 'GET', '/api/view-as', undefined, { 'x-section': '2' })).json().section).toBe(2)
    expect((await me(t, 'helper@example.com', 'debug')).permissions).toContain('administer')
    expect((await t.as('helper@example.com', 'GET', '/api/people')).statusCode).toBe(403)
    // The stand-in that sees everything still cannot change who has access.
    expect((await t.as('helper@example.com', 'POST', '/api/people', { email: 'new@example.com', name: 'New', role: 'leader', permissions: ['administer'], active: true }, { 'x-view-as': 'debug' })).statusCode).toBe(403)
    expect(await t.db.selectFrom('person').select('id').where('email', '=', 'new@example.com').execute()).toEqual([])
    await t.db.deleteFrom('permission').where('person_id', '=', h.id).where('permission', '=', 'tester').execute()
    expect((await off.as('admin@example.com', 'GET', '/api/view-as')).statusCode).toBe(404)
  })
  it('switches who the server thinks is asking', async () => {
    expect((await me(t, 'admin@example.com', 'commissioner')).role).toBe('commissioner')
    // For the build: one stand-in that may do everything, and sees the roster and the group's pages.
    const all = await me(t, 'admin@example.com', 'debug')
    expect([all.role, all.permissions.length]).toEqual(['commissioner', 9])
    expect((await t.as('admin@example.com', 'GET', '/api/members', undefined, { 'x-view-as': 'debug' })).json().length).toBeGreaterThan(0)
    expect((await t.as('admin@example.com', 'GET', '/api/group', undefined, { 'x-view-as': 'debug' })).statusCode).toBe(200)
    expect((await me(off, 'admin@example.com', 'debug')).email).toBe('admin@example.com')
    // One level of leader: the stand-in has what every leader has, and nothing that is ticked for the few.
    const leader = await me(t, 'admin@example.com', 'leader')
    expect(leader).toMatchObject({ role: 'leader', name: 'Senior Scouter (test)', email: 'leader@test.invalid' })
    expect([...leader.permissions].sort()).toEqual(['badges', 'basic', 'messages', 'money', 'private', 'schedule', 'senior'])
    expect((await t.as('admin@example.com', 'GET', '/api/people', undefined, { 'x-view-as': 'leader' })).statusCode).toBe(403)
    // The plain Scouter stand-in has the roster and what IT setup gives; both leader stand-ins may be put in any section.
    const plain = await me(t, 'admin@example.com', 'leader-basic')
    expect([plain.name, [...plain.permissions].sort()]).toEqual(['Scouter (test)', ['badges', 'basic']])
    expect(plain.sections.length).toBeGreaterThan(1)
    expect(await me(t, 'admin@example.com', `youth:${kid}`)).toMatchObject({ role: 'youth', email: `youth-${kid}@test.invalid` })
    const parent = await me(t, 'admin@example.com', 'family:kfamily@example.com')
    expect([parent.role, parent.name]).toEqual(['parent', 'Parent of Kim (test)'])
    const members = (await t.as('admin@example.com', 'GET', '/api/members', undefined, { 'x-view-as': 'family:kfamily@example.com' })).json()
    expect(members.map((m: { id: number }) => m.id)).toEqual([kid])
    expect((await t.as('admin@example.com', 'GET', '/api/view-as', undefined, { 'x-view-as': 'commissioner' })).json().current).toBe('commissioner')
  })
  it('is ignored for anyone else, when off, or for an unknown key', async () => {
    expect((await me(t, 'helper@example.com', 'commissioner')).role).toBe('leader')
    expect((await me(off, 'admin@example.com', 'commissioner')).role).toBe('leader')
    expect((await me(t, 'admin@example.com', 'youth:99999')).email).toBe('admin@example.com')
  })
  it('can be look-only, for an instance with real records', async () => {
    const ro = await setup('viewas_ro', { viewAs: true, viewAsReadOnly: true })
    await ro.person('admin@example.com', 'leader', ['administer', 'basic'])
    expect((await ro.as('admin@example.com', 'GET', '/api/me', undefined, { 'x-view-as': 'commissioner' })).json().role).toBe('commissioner')
    expect((await ro.as('admin@example.com', 'POST', '/api/threads', { subject: 'x', body: 'y' }, { 'x-view-as': 'commissioner' })).statusCode).toBe(403)
    expect((await ro.as('admin@example.com', 'POST', '/api/threads', { subject: 'x', body: 'y' })).statusCode).toBe(201)
    await ro.close()
    // In test mode, messages can be tried as a stand-in even there; nothing else can.
    const tm = await setup('viewas_ro_test', { viewAs: true, viewAsReadOnly: true, messaging: 'test' })
    await tm.person('admin@example.com', 'leader', ['administer', 'basic'])
    expect((await tm.as('admin@example.com', 'POST', '/api/threads', { subject: 'x', body: 'y' }, { 'x-view-as': 'commissioner' })).statusCode).toBe(201)
    expect((await tm.as('admin@example.com', 'PUT', '/api/contact', { sms: 'none', phone: '' }, { 'x-view-as': 'commissioner' })).statusCode).toBe(403)
    await tm.close()
    // Two fresh databases in one test: slow when the whole suite runs at once.
  }, 120_000)
  it('offers the leaders and the commissioner who sign in, with their own access', async () => {
    const v = await setup('viewas_people', { viewAs: true })
    await v.person('admin@example.com', 'leader', ['administer', 'basic'])
    await v.person('helper@example.com', 'leader', ['basic', 'badges'])
    await v.person('gc@example.com', 'commissioner', [])
    const list = (await v.as('admin@example.com', 'GET', '/api/view-as')).json().personas.filter((p: { group: string }) => p.group === 'A particular leader')
    expect(list.map((p: { name: string }) => p.name)).toHaveLength(2) // not oneself
    const lee = (await v.db.insertInto('member').values({ first_name: 'Lee', last_name: 'L', kind: 'leader', role: 'scouter' }).returning('id').executeTakeFirstOrThrow()).id
    const onRoster = (await v.as('admin@example.com', 'GET', '/api/view-as')).json().personas.find((p: { key: string }) => p.key === `leader:${lee}`)
    expect(onRoster.name).toBe('Lee L (no sign-in yet)')
    const asLee = (await v.as('admin@example.com', 'GET', '/api/me', undefined, { 'x-view-as': onRoster.key })).json()
    // Someone with no sign-in yet starts as a Scouter.
    expect([asLee.role, [...asLee.permissions].sort()]).toEqual(['leader', ['badges', 'basic']])
    const helper = list.find((p: { name: string }) => p.name.endsWith('(Leader)'))
    const me = (await v.as('admin@example.com', 'GET', '/api/me', undefined, { 'x-view-as': helper.key })).json()
    expect([me.role, [...me.permissions].sort(), me.name.endsWith('(test)')]).toEqual(['leader', ['badges', 'basic', 'messages', 'money', 'private', 'schedule', 'senior'], true])
    expect((await v.as('admin@example.com', 'GET', '/api/people', undefined, { 'x-view-as': helper.key })).statusCode).toBe(403)
    await v.close()
  })

  it('offers only the people of the section being looked at', async () => {
    const cub = await t.db.insertInto('member').values({ first_name: 'Cubby', last_name: 'Elsewhere', kind: 'youth', role: 'scout', section_id: 2 }).returning('id').executeTakeFirstOrThrow()
    await t.db.insertInto('member_section').values({ member_id: cub.id, section_id: 2, st_id: null, role: 'scout', status: 'active', patrol_id: null, joined_on: null, left_on: null }).execute()
    const names = async (section: number) => ((await t.as('admin@example.com', 'GET', '/api/view-as', undefined, { 'x-section': String(section) })).json().personas as { name: string; group: string }[]).filter((p) => p.group === 'A particular youth').map((p) => p.name)
    expect(await names(2)).toEqual(['Cubby Elsewhere'])
    expect(await names(3)).not.toContain('Cubby Elsewhere')
    expect((await names(3)).length).toBeGreaterThan(0)
  })
})
