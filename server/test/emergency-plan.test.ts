// The emergency response plan as a PDF, the troop's logo, and the hospitals near a place.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'
import { frame, pixel } from '../src/planmap.js'
import { unpack, waysToSay } from '../src/hospitals.js'

let t: Awaited<ReturnType<typeof setup>>
let camp = 0
const asked: string[] = []
const fake = (async (url: string | URL, init?: RequestInit) => {
  asked.push(String(url))
  if (String(url).includes('nominatim')) return new Response(JSON.stringify(String(url).includes('Nowhere') ? [] : [{ lat: '45.8', lon: '-77.2', display_name: 'Camp, Ontario' }]))
  if (String(url).includes('valhalla')) {
    const sent = JSON.parse(String(init?.body))
    expect(Object.keys(sent.locations[0]).sort()).toEqual(['lat', 'lon'])
    if (sent.locations[1].lat === 0) return new Response('{"error":"No path"}', { status: 400 })
    return new Response(JSON.stringify({ trip: { summary: { length: 12.34, time: 905 }, legs: [{ shape: '_p~iF~ps|U_ulLnnqC_mqNvxq`@', maneuvers: [{ instruction: 'Drive north.', length: 0.02 }, { instruction: 'Turn left onto Main Street.', length: 12.3 }, { instruction: 'Your destination is on the left.', length: 0 }] }] } }))
  }
  if (String(url).includes('tile.openstreetmap.org')) return String(url).includes('/0/') ? new Response('no', { status: 503 }) : new Response(PNG)
  expect(String(init?.body)).toContain('amenity%3Dhospital')
  return new Response(JSON.stringify({ elements: [
    { lat: 46.5, lon: -77.2, tags: { name: 'Far General', emergency: 'yes' } },
    { center: { lat: 45.81, lon: -77.2 }, tags: { name: 'Near Hospital', 'addr:housenumber': '1', 'addr:street': 'Main St', 'addr:city': 'Town', phone: '555-0100' } },
    { lat: 45.81, lon: -77.2, tags: { name: 'Near Hospital' } },
    { lat: 45.8, lon: -77.2, tags: { name: 'Clinic', emergency: 'no' } },
  ] }))
}) as typeof fetch
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

beforeAll(async () => {
  t = await setup('plan', { fetch: fake })
  await t.person('lead@example.com', 'leader', ['administer', 'basic', 'private', 'it', 'schedule'])
  await t.person('mum@example.com', 'parent')
  const m = await t.db.insertInto('member').values({ first_name: 'Kim', last_name: 'K', kind: 'youth', role: 'scout' }).returning('id').executeTakeFirstOrThrow()
  camp = (await t.db.insertInto('event').values({ title: 'Winter camp', starts_at: new Date(Date.now() + 5 * 86400_000), location: 'Camp (1 Road, Town)', signups_open: true, first_aiders: 'Lee L' }).returning('id').executeTakeFirstOrThrow()).id
  await t.db.insertInto('event_signup').values({ event_id: camp, member_id: m.id, answer: 'yes' }).execute()
})
afterAll(async () => t?.close())

describe('the emergency response plan', () => {
  it('is a PDF for leaders who may see private details, and nobody else', async () => {
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf`)).statusCode).toBe(403)
    const res = await t.as('lead@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf`)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}/emergency-list`)).json()).toMatchObject({ firstAiders: 'Lee L', hospital: '' })
  })
  it('carries the logo and the heading IT sets', async () => {
    expect((await t.as('mum@example.com', 'PUT', '/api/it/documents', { name: 'x', numbers: '', contacts: '', procedures: '', communications: '', kits: '' })).statusCode).toBe(403)
    const words = { contacts: 'Group Commissioner: A B, 555-0101', procedures: '', communications: 'By phone.', kits: 'In the trailer' }
    const saved = (await t.as('lead@example.com', 'PUT', '/api/it/documents', { name: '1st Example Scouts', numbers: '911', ...words })).json()
    expect(saved).toMatchObject({ name: '1st Example Scouts', ownLogo: false, communications: 'By phone.' })
    expect(saved.procedures).toContain('Lost or missing youth')
    const put = (body: Buffer) => t.as('lead@example.com', 'PUT', '/api/it/logo', body, { 'content-type': 'application/octet-stream' })
    expect((await put(Buffer.from('not a picture'))).statusCode).toBe(400)
    expect((await put(PNG)).statusCode).toBe(204)
    const logo = await t.as('mum@example.com', 'GET', '/api/logo')
    expect(logo.headers['content-type']).toBe('image/png')
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf`)).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'DELETE', '/api/it/logo')).statusCode).toBe(204)
    expect((await t.as('lead@example.com', 'GET', '/api/it/documents')).json().ownLogo).toBe(false)
  })
})

describe('hospitals near a place', () => {
  it('are the nearest first, without clinics that take no emergencies, each once', async () => {
    expect((await t.as('mum@example.com', 'GET', '/api/hospitals?near=Camp')).statusCode).toBe(403)
    const res = (await t.as('lead@example.com', 'GET', `/api/hospitals?near=${encodeURIComponent('Camp (1 Road, Town)')}`)).json()
    expect(res.hospitals.map((h: { name: string }) => h.name)).toEqual(['Near Hospital', 'Far General'])
    expect(res.hospitals[0]).toMatchObject({ address: '1 Main St, Town', phone: '555-0100', emergency: false })
    expect(res.hospitals[0].km).toBeLessThan(2)
  })
  it('says so when the map does not know the place', async () => {
    expect((await t.as('lead@example.com', 'GET', '/api/hospitals?near=Nowhere')).statusCode).toBe(404)
    expect(waysToSay('Camp (1 Road, Town)')).toEqual(['Camp (1 Road, Town)', '1 Road, Town', 'Camp'])
    expect(waysToSay('Camp Example (Cabin 1)')).toEqual(['Camp Example (Cabin 1)', 'Camp Example'])
  })
})

describe('the way to the hospital by road', () => {
  it('is a line per turn, for those who plan events', async () => {
    const q = 'fromLat=45.8&fromLon=-77.2&toLat=45.81&toLon=-77.2'
    expect((await t.as('mum@example.com', 'GET', `/api/directions?${q}`)).statusCode).toBe(403)
    const near = (await t.as('lead@example.com', 'GET', '/api/hospitals?near=Camp')).json()
    expect(near.spot).toEqual({ lat: 45.8, lon: -77.2 })
    expect(near.hospitals[0]).toMatchObject({ lat: 45.81, lon: -77.2 })
    expect((await t.as('lead@example.com', 'GET', `/api/directions?${q}`)).json()).toEqual({ km: 12.3, minutes: 15, steps: ['Drive north.', 'Turn left onto Main Street. Go 12 km.', 'Your destination is on the left.'], line: [[3.85, -12.02], [4.07, -12.095], [4.3252, -12.6453]] })
    expect(unpack('')).toEqual([])
    expect((await t.as('lead@example.com', 'GET', '/api/directions?fromLat=45.8&fromLon=-77.2&toLat=0&toLon=0')).statusCode).toBe(404)
    expect((await t.as('lead@example.com', 'GET', '/api/directions?fromLat=143.8&fromLon=-77.2&toLat=0&toLon=0')).statusCode).toBe(400)
  })
})

describe('the pin on the map', () => {
  it('finds hospitals without searching by name, is kept with the event and prints on the plan', async () => {
    const before = asked.filter((u) => u.includes('nominatim')).length
    const near = (await t.as('lead@example.com', 'GET', '/api/hospitals?lat=45.8&lon=-77.2')).json()
    expect(near).toMatchObject({ found: '', spot: { lat: 45.8, lon: -77.2 } })
    expect(near.hospitals[0].name).toBe('Near Hospital')
    expect(asked.filter((u) => u.includes('nominatim')).length).toBe(before)
    expect((await t.as('lead@example.com', 'GET', '/api/hospitals')).statusCode).toBe(400)
    const e = (await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json()
    expect(e.pin).toBeNull()
    const input = { title: e.title, kind: e.kind, startsAt: e.startsAt, endsAt: null, allDay: false, location: e.location, status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, signupsOpen: true, requirementIds: [] }
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}`, { ...input, pin: { lat: 45.8, lon: -77.2 } })).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json().pin).toEqual({ lat: 45.8, lon: -77.2 })
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}/emergency-list`)).json().event.pin).toEqual({ lat: 45.8, lon: -77.2 })
    // Saving without a word about the pin keeps it; null takes it away.
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}`, input)).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json().pin).toEqual({ lat: 45.8, lon: -77.2 })
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}`, { ...input, pin: { lat: 143.8, lon: -77.2 } })).statusCode).toBe(400)
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf`)).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}`, { ...input, pin: null })).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json().pin).toBeNull()
  })
})

describe('the plan saved on its own page', () => {
  it('changes the plan and nothing else of the event, for those who schedule', async () => {
    const plan = { firstAiders: ' Lee L ', hospital: 'Town General, 1 Main St', meetingPoint: 'Flagpole', pin: { lat: 45.8, lon: -77.2 }, evacuation: '', emergencyDriver: 'Sam S', equipment: '', risks: [{ risk: 'Cold', plan: 'Warm up.', lead: '' }, { risk: ' ', plan: '', lead: '' }] }
    expect((await t.as('mum@example.com', 'PUT', `/api/events/${camp}/plan`, plan)).statusCode).toBe(403)
    expect((await t.as('lead@example.com', 'PUT', '/api/events/999999/plan', plan)).statusCode).toBe(404)
    const before = (await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json()
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}/plan`, plan)).statusCode).toBe(200)
    const e = (await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json()
    expect(e).toMatchObject({ title: before.title, location: before.location, startsAt: before.startsAt, firstAiders: 'Lee L', hospital: 'Town General, 1 Main St', meetingPoint: 'Flagpole', emergencyDriver: 'Sam S', pin: { lat: 45.8, lon: -77.2 }, risks: [{ risk: 'Cold', plan: 'Warm up.', lead: '' }] })
    // The hospital chosen on the map and the way there are kept, and the PDF draws its map from OpenStreetMap's pictures: tile numbers only.
    const route = { name: 'Near Hospital', lat: 45.81, lon: -77.2, line: [[45.8, -77.2], [45.805, -77.21], [45.81, -77.2]] }
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}/plan`, { ...plan, route })).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}/plan`, plan)).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json().route).toEqual(route)
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}`)).json().route ?? null).toBeNull()
    const tilesBefore = asked.filter((u) => u.includes('tile.openstreetmap.org')).length
    const plain = (await t.as('lead@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf?contacts=false`))
    expect(plain.statusCode).toBe(200)
    const tiles = asked.filter((u) => u.includes('tile.openstreetmap.org'))
    expect(tiles.length).toBeGreaterThan(tilesBefore)
    expect(tiles.every((u) => /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/.test(u))).toBe(true)
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}/plan`, { ...plan, pin: null, risks: [] })).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json()).toMatchObject({ pin: null, risks: [], route: null })
  })
})

describe('the risks to pick from', () => {
  it('are the built-in ones until IT writes the troop\'s own', async () => {
    expect((await t.as('mum@example.com', 'GET', '/api/risks')).statusCode).toBe(403)
    const first = (await t.as('lead@example.com', 'GET', '/api/risks')).json()
    expect(first.own).toBe(false)
    expect(first.risks.length).toBeGreaterThan(10)
    expect((await t.as('mum@example.com', 'PUT', '/api/it/risks', { risks: [] })).statusCode).toBe(403)
    const own = (await t.as('lead@example.com', 'PUT', '/api/it/risks', { risks: [{ risk: ' Ice ', plan: 'Check its thickness.', lead: 'Scouters' }, { risk: '', plan: 'dropped', lead: '' }] })).json()
    expect(own).toEqual({ own: true, risks: [{ risk: 'Ice', plan: 'Check its thickness.', lead: 'Scouters' }] })
    expect((await t.as('lead@example.com', 'GET', '/api/risks')).json().risks).toHaveLength(1)
    expect((await t.as('lead@example.com', 'PUT', '/api/it/risks', { risks: [] })).json().own).toBe(false)
  })
})

describe('the copy for approval', () => {
  it('has no contact list, and the committee may have it', async () => {
    await t.person('kev@example.com', 'committee')
    expect((await t.as('kev@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf`)).statusCode).toBe(403)
    const res = await t.as('kev@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf?contacts=false`)
    expect(res.statusCode).toBe(200)
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf?contacts=false`)).statusCode).toBe(403)
    // Every leader sees the roster and private details, whatever is ticked: the copy for approval and the one with contacts.
    await t.person('planner@example.com', 'leader', ['schedule'])
    expect((await t.as('planner@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf?contacts=false`)).statusCode).toBe(200)
    expect((await t.as('planner@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf`)).statusCode).toBe(200)
    // A commissioner given the roster but not private details has the copy for approval only.
    await t.person('gc-roster@example.com', 'commissioner', ['basic'])
    expect((await t.as('gc-roster@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf?contacts=false`)).statusCode).toBe(200)
    expect((await t.as('gc-roster@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf`)).statusCode).toBe(403)
  })
})

describe('the plan in full', () => {
  it('takes risks and the Scouters going, with a first aid certificate that has run out', async () => {
    const lee = await t.db.insertInto('member').values({ first_name: 'Lee', last_name: 'L', kind: 'leader', role: 'scouter' }).returning('id').executeTakeFirstOrThrow()
    await t.db.insertInto('event_signup').values({ event_id: camp, member_id: lee.id, answer: 'yes' }).execute()
    const q = await t.db.insertInto('qualification').values({ name: 'Standard First Aid', short: 'SFA', category: 'First Aid', term_years: 3 }).returning('id').executeTakeFirstOrThrow()
    await t.db.insertInto('member_qualification').values({ member_id: lee.id, qualification_id: q.id, expires_on: '2020-01-01' }).execute()
    const e = (await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json()
    const input = { title: e.title, kind: e.kind, startsAt: e.startsAt, endsAt: null, allDay: false, location: e.location, status: 'scheduled', description: '', leaderNotes: '', costYouthCents: 0, costLeaderCents: 0, signupsOpen: true, requirementIds: [],
      evacuation: 'Out the front door.', risks: [{ risk: 'Cold', plan: 'Warm up often.', lead: 'Scouters' }, { risk: ' ', plan: 'dropped', lead: '' }] }
    expect((await t.as('lead@example.com', 'PUT', `/api/events/${camp}`, input)).statusCode).toBe(200)
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json()).toMatchObject({ evacuation: 'Out the front door.', risks: [{ risk: 'Cold', plan: 'Warm up often.', lead: 'Scouters' }] })
    const pdf = await t.as('lead@example.com', 'GET', `/api/events/${camp}/emergency-plan.pdf`)
    expect(pdf.statusCode).toBe(200)
    expect(pdf.rawPayload.length).toBeGreaterThan(3000)
    // With no first aiders named, the plan names who is going with first aid in date: nobody while Lee's has run out.
    await t.db.updateTable('event').set({ first_aiders: '' }).where('id', '=', camp).execute()
    const list = () => t.as('lead@example.com', 'GET', `/api/events/${camp}/emergency-list`).then((r) => r.json().firstAiders)
    expect(await list()).toBe('')
    await t.db.updateTable('member_qualification').set({ expires_on: '2999-01-01' }).where('member_id', '=', lee.id).execute()
    expect(await list()).toBe('Lee L (Standard First Aid)')
    expect((await t.as('lead@example.com', 'GET', `/api/events/${camp}`)).json().firstAidersGoing).toBe('Lee L (Standard First Aid)')
    expect((await t.as('mum@example.com', 'GET', `/api/events/${camp}`)).json().firstAidersGoing).toBe('')
  })
})

describe('the map on the printed plan', () => {
  it('is framed around the pin, and wide enough to take the hospital in', () => {
    expect(pixel({ lat: 0, lon: 0 }, 0)).toEqual([128, 128])
    const one = frame([{ lat: 45.8, lon: -77.2 }], 683, 400)
    expect(one.zoom).toBe(14)
    const [x, y] = pixel({ lat: 45.8, lon: -77.2 }, 14)
    expect(Math.abs(x - one.left - 341.5)).toBeLessThan(1)
    expect(Math.abs(y - one.top - 200)).toBeLessThan(1)
    const two = frame([{ lat: 45.8, lon: -77.2 }, { lat: 46.5, lon: -77.9 }], 683, 400)
    expect(two.zoom).toBeLessThan(11)
    for (const s of [{ lat: 45.8, lon: -77.2 }, { lat: 46.5, lon: -77.9 }]) {
      const [px, py] = pixel(s, two.zoom)
      expect(px - two.left).toBeGreaterThanOrEqual(36); expect(px - two.left).toBeLessThanOrEqual(683 - 36)
      expect(py - two.top).toBeGreaterThanOrEqual(36); expect(py - two.top).toBeLessThanOrEqual(400 - 36)
    }
  })
})
