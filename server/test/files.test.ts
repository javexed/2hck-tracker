// Files on events: who may add, fetch and remove them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { fileType } from '../src/routes/files.js'

let t: Awaited<ReturnType<typeof setup>>
let camp: number
const pdf = Buffer.from('%PDF-1.4 hello')
beforeAll(async () => {
  t = await setup('files')
  await t.person('sched@example.com', 'leader', ['basic', 'schedule'])
  await t.person('mum@example.com', 'parent', [])
  camp = (await t.db.insertInto('event').values({ title: 'Camp', starts_at: new Date('2027-05-01T22:00:00Z') }).returning('id').executeTakeFirstOrThrow()).id
})
afterAll(async () => t?.close())
const upload = (who: string, name: string, data: Buffer, audience = 'everyone') =>
  t.as(who, 'POST', `/api/events/${camp}/files?name=${encodeURIComponent(name)}&audience=${audience}`, data, { 'content-type': 'application/octet-stream' })

describe('files on an event', () => {
  it('are added by leaders who schedule, and only kinds we keep', async () => {
    expect((await upload('mum@example.com', 'kit.pdf', pdf)).statusCode).toBe(403)
    expect((await upload('sched@example.com', 'run.exe', Buffer.from('MZ....'))).statusCode).toBe(400)
    expect((await upload('sched@example.com', 'fake.pdf', Buffer.from('<html>'))).statusCode).toBe(400)
    const r = await upload('sched@example.com', 'Kit list.pdf', pdf)
    expect(r.statusCode).toBe(201)
    expect(r.json().files).toMatchObject([{ name: 'Kit list.pdf', type: 'application/pdf', bytes: pdf.length, audience: 'everyone' }])
  })
  it('for leaders stay hidden from families', async () => {
    const plan = (await upload('sched@example.com', 'Emergency plan.pdf', Buffer.from('%PDF-1.4 plan'), 'leaders')).json().files.find((f: { name: string }) => f.name.startsWith('Emergency'))
    const seen = (await t.as('mum@example.com', 'GET', `/api/events/${camp}/files`)).json()
    expect(seen.files.map((f: { name: string }) => f.name)).toEqual(['Kit list.pdf'])
    expect(seen.may.change).toBe(false)
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}/files/${plan.fileId}`)).statusCode).toBe(404)
    expect((await t.as('sched@example.com', 'GET', `/api/events/${camp}/files/${plan.fileId}`)).statusCode).toBe(200)
  })
  it('come back as a download, byte for byte', async () => {
    const [kit] = (await t.as('mum@example.com', 'GET', `/api/events/${camp}/files`)).json().files
    const r = await t.as('mum@example.com', 'GET', `/api/events/${camp}/files/${kit.fileId}`)
    expect(r.rawPayload.equals(pdf)).toBe(true)
    expect(r.headers['content-disposition']).toContain('attachment')
    expect(r.headers['x-content-type-options']).toBe('nosniff')
  })
  it('are removed with their bytes once no event holds them', async () => {
    const [kit] = (await t.as('mum@example.com', 'GET', `/api/events/${camp}/files`)).json().files
    expect((await t.as('mum@example.com', 'DELETE', `/api/events/${camp}/files/${kit.fileId}`)).statusCode).toBe(403)
    expect((await t.as('sched@example.com', 'DELETE', `/api/events/${camp}/files/${kit.fileId}`)).statusCode).toBe(200)
    expect(await t.db.selectFrom('file').select('id').where('id', '=', kit.fileId).execute()).toEqual([])
  })
})
describe('what a file is', () => {
  it('goes by its first bytes, and for Office files its name too', () => {
    expect(fileType(Buffer.from([0x50, 0x4b, 3, 4, 0]), 'a.docx')).toContain('wordprocessingml')
    expect(fileType(Buffer.from([0x50, 0x4b, 3, 4, 0]), 'a.zip')).toBeUndefined()
    expect(fileType(Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'a.txt')).toBe('image/png')
  })
})
