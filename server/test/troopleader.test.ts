// The youth Troop Leader arranges patrols: youth only, in their own section, and nothing else of the roster.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
let tl: number, kim: number, scouter: number
beforeAll(async () => {
  t = await setup('troopleader')
  const add = async (first: string, kind: 'youth' | 'leader', role: string) => (await t.db.insertInto('member').values({ first_name: first, last_name: 'T', kind, role } as never).returning('id').executeTakeFirstOrThrow()).id
  tl = await add('Tess', 'youth', 'troop_leader'); kim = await add('Kim', 'youth', 'scout'); scouter = await add('Sam', 'leader', 'scouter')
  await t.person('leader@example.com', 'leader')
  const link = async (email: string, member: number) => { const p = await t.person(email, 'youth'); await t.db.updateTable('person').set({ member_id: member }).where('email', '=', email).execute(); return p }
  await link('tess@example.com', tl)
  await link('kim@example.com', kim)
})
afterAll(async () => t?.close())

describe('the youth Troop Leader', () => {
  let owls: number
  it('is told they may arrange patrols; another scout is not', async () => {
    expect((await t.as('tess@example.com', 'GET', '/api/me')).json().arrangesPatrols).toBe(true)
    expect((await t.as('kim@example.com', 'GET', '/api/me')).json().arrangesPatrols).toBe(false)
    expect((await t.as('leader@example.com', 'GET', '/api/me')).json().arrangesPatrols).toBe(true)
  })
  it('sees the board with youth names only, and makes, names and fills patrols', async () => {
    expect((await t.as('kim@example.com', 'GET', '/api/patrols/board')).statusCode).toBe(403)
    const made = await t.as('tess@example.com', 'POST', '/api/patrols', { name: 'Owls' })
    expect(made.statusCode).toBe(201)
    owls = made.json().id
    const board = (await t.as('tess@example.com', 'GET', '/api/patrols/board')).json()
    expect(board.may).toEqual({ edit: true, leaders: false })
    expect(board.members.map((m: { firstName: string }) => m.firstName).sort()).toEqual(['Kim', 'Tess'])
    expect(Object.keys(board.members[0]).sort()).toEqual(['firstName', 'id', 'kind', 'lastName', 'patrolId'])
    expect((await t.as('tess@example.com', 'PUT', `/api/patrols/${owls}/members/${kim}`)).statusCode).toBe(204)
    expect((await t.as('tess@example.com', 'PUT', `/api/patrols/${owls}`, { name: 'Night Owls' })).statusCode).toBe(200)
    expect((await t.as('tess@example.com', 'GET', '/api/patrols/board')).json().members.find((m: { id: number }) => m.id === kim).patrolId).toBe(owls)
  })
  it('does not place Scouters, and gets nothing more of the roster', async () => {
    expect((await t.as('tess@example.com', 'PUT', `/api/patrols/${owls}/members/${scouter}`)).statusCode).toBe(404)
    expect((await t.as('tess@example.com', 'GET', `/api/members/${kim}`)).statusCode).toBe(404)
    expect((await t.as('tess@example.com', 'GET', '/api/members')).json().map((m: { id: number }) => m.id)).toEqual([tl])
    expect((await t.as('tess@example.com', 'PUT', `/api/members/${kim}`, {})).statusCode).not.toBe(200)
    // A leader's board has the Scouters too.
    const full = (await t.as('leader@example.com', 'GET', '/api/patrols/board')).json()
    expect(full.may).toEqual({ edit: true, leaders: true })
    expect(full.members.map((m: { firstName: string }) => m.firstName).sort()).toEqual(['Kim', 'Sam', 'Tess'])
  })
  it('stops when they are no longer Troop Leader, and another scout never could', async () => {
    expect((await t.as('kim@example.com', 'PUT', `/api/patrols/${owls}/members/${tl}`)).statusCode).toBe(403)
    expect((await t.as('kim@example.com', 'DELETE', `/api/patrols/${owls}`)).statusCode).toBe(403)
    await t.db.updateTable('member').set({ role: 'scout' } as never).where('id', '=', tl).execute()
    expect((await t.as('tess@example.com', 'DELETE', `/api/members/${kim}/patrol`)).statusCode).toBe(403)
    expect((await t.as('tess@example.com', 'GET', '/api/patrols/board')).statusCode).toBe(403)
  })
})
