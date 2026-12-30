// Invitations: the email carries the answer links and the event as a calendar file.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { eventIcs, plain } from '../src/ics.js'

let t: Awaited<ReturnType<typeof setup>>
let camp: number
beforeAll(async () => {
  t = await setup('invite', { messaging: 'test' })
  await t.person('admin@example.com', 'leader', ['administer', 'basic', 'messages', 'private'])
  await t.person('mum@example.com', 'parent', [])
  const kim = (await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('member_viewer').values({ member_id: kim, email: 'mum@example.com' }).execute()
  camp = (await t.db.insertInto('event').values({ title: 'Winter Camp; bring skis', location: 'Camp, North', description: '<p>Pack <b>warm</b> &amp; dry.</p><ul><li>Skis</li></ul>', starts_at: new Date('2027-02-05T23:00:00Z'), ends_at: new Date('2027-02-07T17:00:00Z') }).returning('id').executeTakeFirstOrThrow()).id
})
afterAll(async () => t?.close())

describe('an invitation', () => {
  it('adds the answer links and the calendar file to each email', async () => {
    const r = await t.as('admin@example.com', 'POST', '/api/messages', { audience: { kind: 'event_unanswered', eventId: camp }, subject: 'Camp', body: 'Hello', smsText: '', urgent: false, inviteEventId: camp })
    expect(r.statusCode).toBe(201)
    const [mail] = (await t.as('admin@example.com', 'GET', '/api/test-centre')).json()
    expect(mail.body).toContain(`Yes: https://tracker.example.com/events/${camp}?answer=yes`)
    expect(mail.attachmentName).toBe('winter-camp-bring-skis.ics')
    expect(mail.attachment).toContain('DTSTART:20270205T230000Z')
    expect(mail.attachment).toContain('SUMMARY:Winter Camp\\; bring skis')
    expect(mail.attachment).toContain('LOCATION:Camp\\, North')
    expect(mail.attachment).toContain('DESCRIPTION:Pack warm & dry.\\nSkis')
  })
  it('refuses an event that is not there, and leaves ordinary messages alone', async () => {
    const base = { audience: { kind: 'everyone' }, subject: 'Hi', body: 'Hello', smsText: '', urgent: false }
    expect((await t.as('admin@example.com', 'POST', '/api/messages', { ...base, inviteEventId: 9999 })).statusCode).toBe(400)
    await t.as('admin@example.com', 'POST', '/api/messages', base)
    expect((await t.as('admin@example.com', 'GET', '/api/test-centre')).json()[0]).toMatchObject({ attachmentName: '', attachment: '' })
  })
  it('gives the calendar file to anyone signed in', async () => {
    const r = await t.as('mum@example.com', 'GET', `/api/events/${camp}/calendar.ics`)
    expect(r.headers['content-type']).toContain('text/calendar')
    expect(r.body.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
  })
})
describe('the whole calendar as a file', () => {
  it('holds what the person sees, each event once, and leaves leaders-only events out for a family', async () => {
    await t.db.insertInto('event').values({ title: 'Scouter night', leaders_only: true, starts_at: new Date(Date.now() + 5 * 86400000) }).execute()
    await t.db.insertInto('event').values({ title: 'Long ago', starts_at: new Date(Date.now() - 90 * 86400000) }).execute()
    const soon = (await t.db.insertInto('event').values({ title: 'Soon', starts_at: new Date(Date.now() + 2 * 86400000) }).returning('id').executeTakeFirstOrThrow()).id
    const mine = await t.as('mum@example.com', 'GET', '/api/calendar.ics')
    expect(mine.headers['content-type']).toContain('text/calendar')
    expect(mine.body.match(/BEGIN:VCALENDAR/g)).toHaveLength(1)
    expect(mine.body).toContain(`UID:event-${soon}@tracker.example.com`)
    expect(mine.body).toContain('SUMMARY:Soon')
    expect(mine.body).not.toContain('Scouter night')
    expect(mine.body).not.toContain('Long ago')
    expect((await t.as('admin@example.com', 'GET', '/api/calendar.ics')).body).toContain('SUMMARY:Scouter night')
  })
})
describe('the calendar file', () => {
  const e = { id: 1, title: 'T', starts_at: new Date('2027-03-10T05:00:00Z'), ends_at: null, all_day: true, location: '', description: 'x'.repeat(200), status: 'scheduled', updated_at: new Date(0) }
  it('writes an all-day event as dates, and folds long lines', () => {
    const ics = eventIcs(e, 'h', '')
    expect(ics).toContain('DTSTART;VALUE=DATE:20270310\r\nDTEND;VALUE=DATE:20270311')
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true)
  })
  it('turns HTML into plain text', () => expect(plain('<p>a</p><p>b<br>c</p>')).toBe('a\nb\nc'))
})
