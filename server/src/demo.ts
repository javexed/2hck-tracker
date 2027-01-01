// The demo: on the preview copy only (DEMO=on), the tracker keeps a set of made-up things ready to try:
// a meeting that is on now, a camp next weekend with its sign-up sheet and timetable, things waiting for
// an answer, some money and a seacan. Everything it makes is remembered, so "reset" takes exactly that away
// and makes it again; what testers add elsewhere is theirs to tidy.
import { sql, type Kysely } from 'kysely'
import { SCOUTS_SECTION } from 'shared'
import type { Database } from './db.js'
import { syncEventCounts } from './counters.js'

const KEY = 'demo_made'
const GROUP = 6
type Made = { events: number[]; threads: number[]; proposals: number[]; ledger: number[]; equipment: number[]; marks: [number, string][]; stock: string[]; notices?: number[]; payAccount?: boolean; meetingEnds: string; ids: DemoIds }
/** youth and family: the made-up youth the demo's waiting things are about, and their family's address, to see the pages as. */
export interface DemoIds { meeting: number | null; camp: number | null; thread: number | null; proposal: number | null; youth: number | null; family: string | null; sheet: number | null; adults: number | null; offers: number | null }
const NONE: DemoIds = { meeting: null, camp: null, thread: null, proposal: null, youth: null, family: null, sheet: null, adults: null, offers: null }

async function read(db: Kysely<Database>): Promise<Made | null> {
  const v = (await db.selectFrom('troop_setting').select('value').where('key', '=', KEY).executeTakeFirst())?.value
  try { return v ? (JSON.parse(v) as Made) : null } catch { return null }
}
export const demoIds = async (db: Kysely<Database>): Promise<DemoIds> => ({ ...NONE, ...(await read(db))?.ids })

/** Takes away what the demo made. Rows that hang off an event (answers, shifts, attendance, hours) go with it. */
async function clear(db: Kysely<Database>, made: Made) {
  if (made.events.length) {
    await db.deleteFrom('tally_entry').where('event_id', 'in', made.events).execute()
    await db.deleteFrom('payment').where('event_id', 'in', made.events).execute()
    await db.deleteFrom('event_proposal').where('event_id', 'in', made.events).execute()
    await db.deleteFrom('event').where('id', 'in', made.events).execute()
  }
  if (made.threads.length) await db.deleteFrom('thread').where('id', 'in', made.threads).execute()
  if (made.proposals.length) await db.deleteFrom('event_proposal').where('id', 'in', made.proposals).execute()
  if (made.ledger.length) await db.deleteFrom('ledger_entry').where('id', 'in', made.ledger).execute()
  if (made.equipment.length) await db.deleteFrom('equipment').where('id', 'in', made.equipment).execute()
  for (const [member, requirement] of made.marks) await db.deleteFrom('requirement_mark').where('member_id', '=', member).where('requirement_id', '=', requirement).where('state', '=', 'ready').execute()
  if (made.notices?.length) {
    // With the payment a confirmed one put into a wallet.
    const paid = (await db.selectFrom('etransfer_notice').select('payment_id').where('id', 'in', made.notices).where('payment_id', 'is not', null).execute()).map((n) => n.payment_id!)
    await db.deleteFrom('etransfer_notice').where('id', 'in', made.notices).execute()
    if (paid.length) await db.deleteFrom('payment').where('id', 'in', paid).execute()
  }
  if (made.payAccount) await db.deleteFrom('payment_account').where('section_id', '=', SCOUTS_SECTION).where('etransfer_email', '=', DEMO_PAY).where('square_on', '=', false).execute()
  // The made-up stock goes only where it is still as the demo left it: a count someone has since changed is theirs.
  for (const [i, badge] of made.stock.entries()) await db.deleteFrom('badge_stock').where('section_id', '=', SCOUTS_SECTION).where('badge_id', '=', badge).where('minimum', '=', 3).where('on_hand', '=', STOCK[i] ?? -1).execute()
}

const DEMO_PAY = 'treasurer@example.invalid'
const STOCK = [6, 2, 0, 4]
const hours = (n: number) => n * 3600000
/** The Saturday after next Friday, 09:00 Toronto-ish (kept simple: local midnight plus hours in UTC-5). */
function nextFriday(from: Date) {
  const d = new Date(from)
  d.setUTCHours(23, 0, 0, 0) // 18:00 in Toronto, winter
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7 || 7))
  return d
}

/** Makes the whole demo afresh. One at a time, and all or nothing: a second one waits, then clears what the first made. */
export const resetDemo = (db: Kysely<Database>): Promise<DemoIds> => db.transaction().execute(async (tx) => {
  await sql`select pg_advisory_xact_lock(7302614)`.execute(tx)
  return remake(tx)
})
async function remake(db: Kysely<Database>): Promise<DemoIds> {
  const before = await read(db)
  if (before) await clear(db, before)
  const now = new Date()
  const youth = await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('kind', '=', 'youth').where('status', '=', 'active').where('section_id', '=', SCOUTS_SECTION).orderBy('id').execute()
  const leaders = await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('kind', '=', 'leader').where('status', '=', 'active').where('section_id', '=', SCOUTS_SECTION).orderBy('id').execute()
  const made: Made = { events: [], threads: [], proposals: [], ledger: [], equipment: [], marks: [], stock: [], meetingEnds: '', ids: { ...NONE } }

  // 1. A meeting that is on now: started half an hour ago, everyone but two said yes.
  const starts = new Date(now.getTime() - hours(0.5))
  const meeting = await db.insertInto('event').values({ title: 'Demo: troop meeting (on now)', kind: 'Meeting', starts_at: starts, ends_at: new Date(starts.getTime() + hours(2)), location: 'Scout hall', sections: [SCOUTS_SECTION], description: 'Made for the demo. Take attendance from the home page.' }).returning('id').executeTakeFirstOrThrow()
  made.events.push(meeting.id); made.ids.meeting = meeting.id; made.meetingEnds = new Date(starts.getTime() + hours(2)).toISOString()
  const going = [...youth.slice(2), ...leaders]
  if (going.length) await db.insertInto('event_signup').values(going.map((m) => ({ event_id: meeting.id, member_id: m.id, answer: 'yes' as const, st_section: null, st_status: null, recorded_by: 'Demo' }))).execute()

  // 2. A camp next weekend: a cost, two nights, service hours, a sign-up sheet and a timetable. Half have answered.
  const friday = nextFriday(now)
  const sunday = new Date(friday.getTime() + hours(45))
  const camp = await db.insertInto('event').values({
    title: 'Demo: winter skills camp', kind: 'Camp', starts_at: friday, ends_at: sunday, location: 'Camp Sample, Lodge 2', sections: [SCOUTS_SECTION], nights: 2, service_hours: 2, cost_youth_cents: 4500, signups_open: true,
    description: 'Made for the demo. Two nights in the lodge: fire lighting, shelters and a night hike.', first_aiders: leaders[0] ? `${leaders[0].first_name} ${leaders[0].last_name}` : '', hospital: 'Sample General Hospital', meeting_point: 'Flagpole by the lodge',
  }).returning('id').executeTakeFirstOrThrow()
  made.events.push(camp.id); made.ids.camp = camp.id
  const half = [...youth.filter((_, i) => i % 2 === 0), ...leaders.slice(0, 3)]
  if (half.length) await db.insertInto('event_signup').values(half.map((m) => ({ event_id: camp.id, member_id: m.id, answer: 'yes' as const, st_section: null, st_status: null, recorded_by: 'Demo' }))).execute()
  const sat = new Date(friday.getTime() + hours(15))
  const shifts = await db.insertInto('event_shift').values([
    { event_id: camp.id, title: 'Cook breakfast', starts_at: sat, ends_at: new Date(sat.getTime() + hours(1.5)), wanted: 3 },
    { event_id: camp.id, title: 'Clean-up after supper', starts_at: new Date(sat.getTime() + hours(10)), ends_at: new Date(sat.getTime() + hours(11)), wanted: 3 },
    { event_id: camp.id, title: 'Bring a tarp', starts_at: null, ends_at: null, wanted: 2 },
    { event_id: camp.id, title: 'Drive three scouts', starts_at: null, ends_at: null, wanted: 4 },
  ]).returning(['id', 'title']).execute()
  const on = (title: string) => shifts.find((x) => x.title === title)!.id
  const signups = [
    ...(half[0] ? [{ shift_id: on('Cook breakfast'), member_id: half[0].id, note: '' }] : []),
    ...(half[1] ? [{ shift_id: on('Bring a tarp'), member_id: half[1].id, note: 'I can bring two' }] : []),
    ...(leaders[0] ? [{ shift_id: on('Drive three scouts'), member_id: leaders[0].id, note: 'Room for four' }] : []),
  ]
  if (signups.length) await db.insertInto('event_shift_signup').values(signups).execute()
  await db.insertInto('camp_block').values([
    { event_id: camp.id, day: 0, starts: '19:00', ends: '20:00', kind: 'other', title: 'Arrive and set up bunks' },
    { event_id: camp.id, day: 0, starts: '20:30', ends: '21:30', kind: 'activity', title: 'Campfire', lead: 'Patrol leaders' },
    { event_id: camp.id, day: 1, starts: '08:00', ends: '09:00', kind: 'meal', title: 'Breakfast', menu: 'Pancakes, fruit, hot chocolate', shopping: 'Pancake mix, syrup, apples, cocoa' },
    { event_id: camp.id, day: 1, starts: '09:30', ends: '12:00', kind: 'activity', title: 'Fire lighting and shelters' },
    { event_id: camp.id, day: 1, starts: '19:30', ends: '21:00', kind: 'activity', title: 'Night hike' },
    { event_id: camp.id, day: 2, starts: '10:00', ends: '11:30', kind: 'other', title: 'Clean the lodge and head home' },
  ]).execute()

  // 2b. A fundraiser the weekend after, over two days: shifts for youth, for adults and for anyone, and things to bring.
  // Nobody has answered for the demo's own youth (the first), so their family has it to answer and a sheet to fill.
  const sat2 = new Date(friday.getTime() + hours(15 + 7 * 24)) // Saturday 09:00
  const sun2 = new Date(sat2.getTime() + hours(24))
  const apple = await db.insertInto('event').values({
    title: 'Demo: Apple Day', kind: 'Fundraiser', starts_at: sat2, ends_at: new Date(sun2.getTime() + hours(6)), location: 'Sample Plaza', sections: [SCOUTS_SECTION], service_hours: 2, shift_hours_count: true, signups_open: true,
    description: 'Made for the demo. Two days of tables at the shops. Pick a shift, or something to bring.',
  }).returning('id').executeTakeFirstOrThrow()
  made.events.push(apple.id); made.ids.sheet = apple.id
  const at = (day: Date, h: number) => new Date(day.getTime() + hours(h))
  const tables = await db.insertInto('event_shift').values([
    { event_id: apple.id, title: 'Set up the tables', starts_at: at(sat2, -0.5), ends_at: at(sat2, 0), wanted: 2, audience: 'adults' },
    { event_id: apple.id, title: 'Grocery store table', starts_at: at(sat2, 0), ends_at: at(sat2, 2), wanted: 4, audience: 'anyone' },
    { event_id: apple.id, title: 'Grocery store table', starts_at: at(sat2, 2), ends_at: at(sat2, 4), wanted: 4, audience: 'anyone' },
    { event_id: apple.id, title: 'Hardware store table', starts_at: at(sat2, 0), ends_at: at(sat2, 3), wanted: 3, audience: 'youth' },
    { event_id: apple.id, title: 'Grocery store table', starts_at: at(sun2, 1), ends_at: at(sun2, 3), wanted: 4, audience: 'anyone' },
    { event_id: apple.id, title: 'Grocery store table', starts_at: at(sun2, 3), ends_at: at(sun2, 5), wanted: 4, audience: 'anyone' },
    { event_id: apple.id, title: 'Hardware store table', starts_at: at(sun2, 1), ends_at: at(sun2, 4), wanted: 3, audience: 'youth' },
    { event_id: apple.id, title: 'Count the money', starts_at: at(sun2, 5), ends_at: at(sun2, 6), wanted: 2, audience: 'adults' },
    { event_id: apple.id, title: 'Bring a folding table', starts_at: null, ends_at: null, wanted: 2, audience: 'adults' },
    { event_id: apple.id, title: 'Bake for the volunteers', starts_at: null, ends_at: null, wanted: 3, audience: 'anyone' },
  ]).returning('id').execute()
  const others = youth.slice(1)
  const coming = others.filter((_, i) => i % 3 !== 2)
  if (coming.length) await db.insertInto('event_signup').values(coming.map((m) => ({ event_id: apple.id, member_id: m.id, answer: 'yes' as const, st_section: null, st_status: null, recorded_by: 'Demo' }))).execute()
  // The first Saturday table is full, the next has one, a Sunday one has two; the rest are open.
  const fill: [number, number[]][] = [[1, [0, 1, 2, 3]], [2, [4]], [3, [5, 6]], [4, [0, 1]], [9, [2]]]
  const places = fill.flatMap(([shift, who]) => who.filter((w) => coming[w]).map((w) => ({ shift_id: tables[shift]!.id, member_id: coming[w]!.id, note: shift === 9 ? 'Two dozen muffins' : '' })))
  if (places.length) await db.insertInto('event_shift_signup').values(places).execute()

  // 2b. A sheet where families say every place they could take and a Scouter sets the schedule: offers are in, nothing is set.
  const sat3 = new Date(sat2.getTime() + hours(7 * 24))
  const drive = await db.insertInto('event').values({
    title: 'Demo: Bottle drive', kind: 'Fundraiser', starts_at: sat3, ends_at: at(sat3, 6), location: 'Sample Depot', sections: [SCOUTS_SECTION], service_hours: 2, shift_hours_count: true, signups_open: true, shifts_decided: true,
    description: 'Made for the demo. Families say every shift they could do; a Scouter sets the schedule and sends it.',
  }).returning('id').executeTakeFirstOrThrow()
  made.events.push(drive.id); made.ids.offers = drive.id
  const routes = await db.insertInto('event_shift').values([
    { event_id: drive.id, title: 'Collect, north route', starts_at: at(sat3, 0), ends_at: at(sat3, 2), wanted: 3, audience: 'anyone' },
    { event_id: drive.id, title: 'Collect, south route', starts_at: at(sat3, 0), ends_at: at(sat3, 2), wanted: 3, audience: 'anyone' },
    { event_id: drive.id, title: 'Sort at the depot', starts_at: at(sat3, 2), ends_at: at(sat3, 4), wanted: 4, audience: 'anyone' },
    { event_id: drive.id, title: 'Sort at the depot', starts_at: at(sat3, 4), ends_at: at(sat3, 6), wanted: 3, audience: 'anyone' },
    { event_id: drive.id, title: 'Drive a load to the depot', starts_at: null, ends_at: null, wanted: 2, audience: 'adults' },
  ]).returning('id').execute()
  // Most offer for two or three; the last sort has few takers.
  const could: [number, number[]][] = [[0, [0, 1, 2, 3, 4, 5]], [1, [0, 2, 6, 7]], [2, [1, 3, 4, 5, 6, 8]], [3, [2, 8]]]
  const said = could.flatMap(([shift, who]) => who.filter((w) => others[w]).map((w) => ({ shift_id: routes[shift]!.id, member_id: others[w]!.id, note: '', offered: true, assigned: false })))
  if (others.length) await db.insertInto('event_signup').values(others.slice(0, 9).map((m) => ({ event_id: drive.id, member_id: m.id, answer: 'yes' as const, st_section: null, st_status: null, recorded_by: 'Demo' }))).execute()
  if (said.length) await db.insertInto('event_shift_signup').values(said).execute()

  // 2c. An event for the adults only: parents answer for themselves, with a sheet of their own.
  const sat4 = new Date(sat2.getTime() + hours(14 * 24))
  const clean = await db.insertInto('event').values({
    title: 'Demo: Earth Day park clean-up', kind: 'Community Service', starts_at: sat4, ends_at: at(sat4, 3), location: 'Sample Creek Park', sections: [SCOUTS_SECTION], adults_only: true, signups_open: true,
    description: 'Made for the demo. Parents and Scouters only: answer for yourself.',
  }).returning('id').executeTakeFirstOrThrow()
  made.events.push(clean.id); made.ids.adults = clean.id
  await db.insertInto('event_shift').values([
    { event_id: clean.id, title: 'Sort the recycling', starts_at: at(sat4, 0), ends_at: at(sat4, 1.5), wanted: 4, audience: 'adults' },
    { event_id: clean.id, title: 'Sort the recycling', starts_at: at(sat4, 1.5), ends_at: at(sat4, 3), wanted: 4, audience: 'adults' },
    { event_id: clean.id, title: 'Bring gloves and bags', starts_at: null, ends_at: null, wanted: 3, audience: 'adults' },
  ]).execute()
  for (const id of made.events) await syncEventCounts(db, id)

  // 3. Waiting for an answer: a family's message, a scout's suggestion, badge work marked ready.
  const asker = youth[0]
  if (asker) {
    const family = (await db.selectFrom('member_viewer').select('email').where('member_id', '=', asker.id).executeTakeFirst())?.email ?? 'family@test.invalid'
    made.ids.youth = asker.id
    made.ids.family = family === 'family@test.invalid' ? null : family
    const thread = await db.insertInto('thread').values({ subject: 'What should we pack for winter camp?', started_by: null, started_by_name: `Parent of ${asker.first_name}`, started_by_email: family, member_id: asker.id }).returning('id').executeTakeFirstOrThrow()
    await db.insertInto('thread_message').values({ thread_id: thread.id, from_team: false, person_id: null, author: `Parent of ${asker.first_name}`, body: `Hi, is there a packing list for the winter skills camp? ${asker.first_name} does not have winter boots yet. Thanks!` }).execute()
    made.threads.push(thread.id); made.ids.thread = thread.id
    const proposal = await db.insertInto('event_proposal').values({ section_id: SCOUTS_SECTION, by_person: null, by_name: `${asker.first_name} ${asker.last_name}`.trim(), title: 'Demo: sledding afternoon', kind: 'Outing', starts_at: new Date(friday.getTime() + hours(24 * 15)), ends_at: null, location: 'The big hill in the park', why: 'We have not been sledding this winter and everyone wants to go.', bring: 'Sled, helmet, snow pants' }).returning('id').executeTakeFirstOrThrow()
    made.proposals.push(proposal.id); made.ids.proposal = proposal.id
    // Two requirements this youth has no mark on yet, marked "ready for a Scouter to look at".
    const open = await db.selectFrom('requirement').select('id').where('id', 'not in', db.selectFrom('requirement_mark').select('requirement_id').where('member_id', '=', asker.id)).orderBy('id').limit(2).execute()
    for (const r of open) {
      await db.insertInto('requirement_mark').values({ member_id: asker.id, requirement_id: r.id, state: 'ready', at: now, recorded_by: `Parent of ${asker.first_name}`, recorded_by_person: null, st_outing_id: null } as never).onConflict((oc) => oc.doNothing()).execute()
      made.marks.push([asker.id, r.id])
    }
  }

  // 4. Money and gear. Where the section has no way to pay set, an e-transfer address, and one family saying they sent it.
  if (!(await db.selectFrom('payment_account').select('section_id').where('section_id', '=', SCOUTS_SECTION).executeTakeFirst())) {
    await db.insertInto('payment_account').values({ section_id: SCOUTS_SECTION, etransfer_email: DEMO_PAY, etransfer_note: 'Made for the demo: nothing is really paid.', updated_by: 'Demo' }).execute()
    made.payAccount = true
  }
  const payer = youth[2]
  if (payer) {
    const notice = await db.insertInto('etransfer_notice').values({ section_id: SCOUTS_SECTION, member_id: payer.id, cents: 4500, said_by: `Parent of ${payer.first_name}` }).returning('id').executeTakeFirstOrThrow()
    made.notices = [notice.id]
  }
  const day = (offset: number) => new Date(now.getTime() + hours(24 * offset)).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' })
  const ledger = await db.insertInto('ledger_entry').values([
    { section_id: SCOUTS_SECTION, on_day: day(-20), kind: 'in', cents: 62000, category: 'Fundraising', description: 'Demo: apple day', event_id: null, added_by: 'Demo' },
    { section_id: SCOUTS_SECTION, on_day: day(-9), kind: 'out', cents: 8450, category: 'Camp food', description: 'Demo: groceries for fall camp', event_id: null, added_by: 'Demo' },
    { section_id: SCOUTS_SECTION, on_day: day(-3), kind: 'out', cents: 3275, category: 'Badges', description: 'Demo: badge order', event_id: null, added_by: 'Demo' },
  ]).returning('id').execute()
  made.ledger.push(...ledger.map((l) => l.id))
  const gear = await db.insertInto('equipment').values([
    { section_id: GROUP, in_seacan: true, name: 'Demo: dining shelter', quantity: 3, location: 'Left wall', updated_by: 'Demo' },
    { section_id: GROUP, in_seacan: true, name: 'Demo: two-burner stove', quantity: 4, location: 'Shelf 2', updated_by: 'Demo' },
    { section_id: GROUP, in_seacan: true, name: 'Demo: canoe', quantity: 6, condition: 'fair', location: 'Rack outside', notes: 'One has a cracked seat', updated_by: 'Demo' },
    { section_id: SCOUTS_SECTION, name: 'Demo: 4-person tent', quantity: 5, location: 'Hall cupboard', updated_by: 'Demo' },
  ]).returning(['id', 'name']).execute()
  made.equipment.push(...gear.map((g) => g.id))
  const item = (name: string) => gear.find((g) => g.name === name)!.id
  await db.insertInto('equipment_loan').values([
    { equipment_id: item('Demo: two-burner stove'), section_id: 2, quantity: 2, purpose: 'Cub camp', due_on: day(5), taken_by: 'Demo' },
    { equipment_id: item('Demo: canoe'), section_id: 4, quantity: 3, purpose: 'Venturer trip', due_on: day(-4), taken_by: 'Demo' },
  ]).execute()
  // A little stock in the badge box, where none is counted yet.
  const badges = await db.selectFrom('badge').select('id').where('retired', '=', false).where('id', 'not in', db.selectFrom('badge_stock').select('badge_id').where('section_id', '=', SCOUTS_SECTION)).orderBy('id').limit(4).execute()
  if (badges.length) {
    await db.insertInto('badge_stock').values(badges.map((b, i) => ({ section_id: SCOUTS_SECTION, badge_id: b.id, on_hand: STOCK[i]!, minimum: 3 }))).onConflict((oc) => oc.doNothing()).execute()
    made.stock.push(...badges.map((b) => b.id))
  }

  const value = JSON.stringify(made)
  await db.insertInto('troop_setting').values({ key: KEY, value }).onConflict((oc) => oc.column('key').doUpdateSet({ value })).execute()
  await db.insertInto('audit').values({ person_id: null, action: 'demo reset', detail: JSON.stringify({ events: made.events.length }) }).execute()
  return made.ids
}

/** Run now and then: makes the demo when it is not there, and again once tonight's meeting is over, so one is always on. */
export async function keepDemo(db: Kysely<Database>) {
  const made = await read(db)
  const there = made?.ids.meeting ? await db.selectFrom('event').select(sql<number>`1`.as('x')).where('id', '=', made.ids.meeting).executeTakeFirst() : null
  if (!made || !there || new Date(made.meetingEnds) < new Date()) await resetDemo(db)
}
/** Before a step is tried: the demo is there, with a meeting on now and a youth to try things on. */
export async function readyDemo(db: Kysely<Database>): Promise<DemoIds> {
  await keepDemo(db)
  const ids = await demoIds(db)
  return ids.youth && ids.sheet && ids.adults && ids.offers ? ids : resetDemo(db)
}
