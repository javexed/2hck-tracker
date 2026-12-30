// The planning tools: tasks, activity ideas, campfire programmes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

let t: Awaited<ReturnType<typeof setup>>
beforeAll(async () => {
  t = await setup('planning')
  await t.person('leader@example.com', 'leader', ['basic'])
  await t.person('admin@example.com', 'leader', ['administer', 'basic'])
  await t.person('gc@example.com', 'commissioner')
  await t.person('parent@example.com', 'parent')
})
afterAll(async () => t?.close())
const get = async (who = 'leader@example.com', headers?: Record<string, string>) => (await t.as(who, 'GET', '/api/planning', undefined, headers)).json()
const task = { title: 'Book the hall', notes: '', who: 'Lee Elm', dueOn: '2027-01-15', status: 'todo', eventId: null }

describe('planning', () => {
  it('is for Scouters; the commissioner reads', async () => {
    expect((await t.as('parent@example.com', 'GET', '/api/planning')).statusCode).toBe(403)
    expect((await get('gc@example.com')).may.change).toBe(false)
    expect((await t.as('gc@example.com', 'POST', '/api/tasks', task)).statusCode).toBe(403)
    expect((await t.as('parent@example.com', 'POST', '/api/ideas', { title: 'x', description: '', area: '', minutes: null, place: 'either', materials: '' })).statusCode).toBe(403)
  })
  it('keeps a task board for each section', async () => {
    const made = (await t.as('leader@example.com', 'POST', '/api/tasks', task)).json()
    expect(made.tasks).toMatchObject([{ title: 'Book the hall', who: 'Lee Elm', dueOn: '2027-01-15', status: 'todo' }])
    const id = made.tasks[0].id
    expect((await get('admin@example.com', { 'x-section': '2' })).tasks).toEqual([])
    expect((await t.as('leader@example.com', 'PUT', `/api/tasks/${id}`, { ...task, status: 'done' })).json().tasks[0].status).toBe('done')
    expect((await t.db.selectFrom('task').select('done_at').executeTakeFirstOrThrow()).done_at).toBeTruthy()
    // A task done more than a month ago is off the board.
    await t.db.updateTable('task').set({ done_at: new Date(Date.now() - 40 * 86400000) }).execute()
    expect((await get()).tasks).toEqual([])
    expect((await t.as('leader@example.com', 'DELETE', `/api/tasks/${id}`)).statusCode).toBe(200)
    expect((await t.as('leader@example.com', 'DELETE', `/api/tasks/${id}`)).statusCode).toBe(404)
  })
  it('starts with activity ideas and takes the group\'s own', async () => {
    const before = (await get()).ideas
    expect(before.length).toBeGreaterThan(15)
    expect(before.every((i: { starter: boolean }) => i.starter)).toBe(true)
    const after = (await t.as('leader@example.com', 'POST', '/api/ideas', { title: 'Ice rescue reach', description: 'Reach, throw, go.', area: 'active', minutes: 30, place: 'outdoor', materials: 'Rope' })).json()
    const mine = after.ideas.find((i: { title: string }) => i.title === 'Ice rescue reach')
    expect(mine).toMatchObject({ area: 'active', minutes: 30, place: 'outdoor', starter: false })
    // Ideas are the whole group's.
    expect((await get('admin@example.com', { 'x-section': '2' })).ideas.some((i: { id: number }) => i.id === mine.id)).toBe(true)
    expect((await t.as('leader@example.com', 'DELETE', `/api/ideas/${mine.id}`)).json().ideas).toHaveLength(before.length)
  })
  it('keeps a campfire programme in order', async () => {
    const items = [{ kind: 'opening', title: 'Fire lighting', who: 'Owls', minutes: 3, notes: '' }, { kind: 'song', title: 'A round', who: '', minutes: null, notes: 'Loud' }, { kind: 'closing', title: 'Taps', who: '', minutes: 2, notes: '' }]
    const made = (await t.as('leader@example.com', 'POST', '/api/campfires', { title: 'Fall camp fire', eventId: 99999, heldOn: null, notes: '', items })).json()
    expect(made.campfires).toMatchObject([{ title: 'Fall camp fire', eventId: null, items }])
    const id = made.campfires[0].id
    const swapped = [items[1], items[0], items[2]]
    expect((await t.as('leader@example.com', 'PUT', `/api/campfires/${id}`, { title: 'Fall camp fire', eventId: null, heldOn: '2027-09-20', notes: 'Bring wood', items: swapped })).json().campfires[0]).toMatchObject({ heldOn: '2027-09-20', items: swapped })
    expect((await t.as('leader@example.com', 'POST', '/api/campfires', { title: 'Bad', eventId: null, heldOn: null, notes: '', items: [{ kind: 'dance', title: '', who: '', minutes: null, notes: '' }] })).statusCode).toBe(400)
    expect((await get('admin@example.com', { 'x-section': '2' })).campfires).toEqual([])
    expect((await t.as('leader@example.com', 'DELETE', `/api/campfires/${id}`)).json().campfires).toEqual([])
  })
})
