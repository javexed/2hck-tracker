// A made-up group for a public demo: nobody in it is a real person, and its badges are invented for it
// (the real catalogue comes with an import, and is not ours to hand out). Put into an empty database only.
import type { Kysely } from 'kysely'
import { PERMISSIONS } from 'shared'
import type { Database } from './db.js'
import type { Sealer } from './crypto.js'

/** The address every visitor of a public demo is signed in as. */
export const DEMO_VISITOR = 'visitor@demo.example'

const SCOUTS = 3
const day = (offset: number) => new Date(Date.now() + offset * 86400000)
const ymd = (d: Date) => d.toISOString().slice(0, 10)
/** A weekday evening, Toronto time near enough for a demo (19:00 local is 00:00 UTC the next day in winter). */
const evening = (offset: number) => { const d = day(offset); d.setUTCHours(24, 0, 0, 0); return d }

const SURNAMES = ['Maple', 'Birch', 'Cedar', 'Tamarack', 'Aspen', 'Spruce', 'Willow', 'Hemlock', 'Alder', 'Rowan', 'Juniper', 'Larch']
const YOUTH: Record<number, { names: string[]; born: number; groups: string[]; top: MemberRole }> = {
  1: { names: ['Ada', 'Ben', 'Cleo', 'Dax', 'Esme', 'Finn'], born: 2020, groups: ['Brown Tails', 'White Tails'], top: 'scout' },
  2: { names: ['Gia', 'Hugo', 'Isla', 'Jude', 'Kai', 'Lena', 'Milo', 'Nora'], born: 2017, groups: ['Red Lair', 'Blue Lair'], top: 'scout' },
  3: { names: ['Owen', 'Pia', 'Quill', 'Remy', 'Sage', 'Theo', 'Uma', 'Vik', 'Wren', 'Xavi', 'Yara', 'Zane', 'Arlo', 'Bree'], born: 2013, groups: ['Otters', 'Ravens', 'Wolves'], top: 'troop_leader' },
  4: { names: ['Cass', 'Drew', 'Emery', 'Flynn'], born: 2010, groups: ['Expedition Team'], top: 'scout' },
}
type MemberRole = 'scout' | 'troop_leader' | 'scouter' | 'contact_scouter'
const LEADERS: [string, string, number, MemberRole][] = [
  ['Morgan', 'Fernleaf', 3, 'contact_scouter'], ['Quinn', 'Stonebridge', 3, 'scouter'], ['Robin', 'Lakeshore', 3, 'scouter'],
  ['Jamie', 'Northwind', 2, 'contact_scouter'], ['Sasha', 'Pinecrest', 2, 'scouter'],
  ['Taylor', 'Riverbend', 1, 'contact_scouter'], ['Casey', 'Hilltop', 4, 'contact_scouter'],
]

const BADGES: { id: string; name: string; type: string; sections: number[]; colour: string; mark: string; purpose: string; needs: string[] }[] = [
  { id: 'demo_firelighter', name: 'Fire Lighter', type: 'Personal', sections: [SCOUTS], colour: '#c2410c', mark: 'F', purpose: 'Lay, light and put out a cooking fire safely.',
    needs: ['Explain where a fire may be lit and where it may not.', 'Gather tinder, kindling and fuel, and sort them.', 'Light a fire with no more than three matches.', 'Boil a pot of water on it.', 'Put it out so the ashes are cold to the touch.'] },
  { id: 'demo_knots', name: 'Knot Tyer', type: 'Personal', sections: [SCOUTS], colour: '#1d4ed8', mark: 'K', purpose: 'Know the knots a camp is built with.',
    needs: ['Tie a reef knot and say what it is for.', 'Tie a bowline around your waist.', 'Tie a clove hitch and a round turn and two half hitches.', 'Whip the end of a rope.', 'Teach one knot to a younger member.'] },
  { id: 'demo_trailcook', name: 'Trail Cook', type: 'Personal', sections: [SCOUTS, 4], colour: '#15803d', mark: 'C', purpose: 'Plan and cook a meal for a patrol outdoors.',
    needs: ['Plan a menu for a weekend and its shopping list.', 'Keep food cold and clean without a fridge.', 'Cook a hot meal for your patrol on a stove.', 'Wash up with three basins.'] },
  { id: 'demo_mapreader', name: 'Map Reader', type: 'Personal', sections: [SCOUTS, 4], colour: '#7c3aed', mark: 'M', purpose: 'Find the way with a map and a compass.',
    needs: ['Name ten symbols on a topographic map.', 'Give a six-figure grid reference.', 'Take a bearing and walk it for 200 m.', 'Lead your patrol along a planned route.'] },
  { id: 'demo_firstaid', name: 'First Aider', type: 'Award', sections: [SCOUTS, 4], colour: '#b91c1c', mark: '+', purpose: 'Look after someone who is hurt until help arrives.',
    needs: ['Show how to call for help and what to say.', 'Treat a cut, a burn and a sprain.', 'Put someone in the recovery position.', 'Pack a personal first aid kit.', 'Take part in a practice with a pretend casualty.'] },
  { id: 'demo_nightout', name: 'Nights Out', type: 'Progression', sections: [SCOUTS], colour: '#0f766e', mark: 'N', purpose: 'Camp out, and take a share of the work.',
    needs: ['Pack your own bag from a list you wrote.', 'Pitch a tent with your patrol.', 'Sleep two nights at camp.', 'Help plan one camp from start to finish.'] },
  { id: 'demo_pondwatch', name: 'Pond Watcher', type: 'Personal', sections: [1, 2], colour: '#0369a1', mark: 'P', purpose: 'Find out what lives in and around a pond.',
    needs: ['Visit a pond and draw three things you saw.', 'Tell your Lodge or Lair what one of them eats.', 'Help clean up litter near the water.'] },
  { id: 'demo_helper', name: 'Good Helper', type: 'Personal', sections: [1, 2], colour: '#a16207', mark: 'H', purpose: 'Help at home and at meetings.',
    needs: ['Do a job at home for a week without being asked.', 'Help set up or tidy away at a meeting.', 'Thank someone who helped you.'] },
]
const crest = (colour: string, mark: string) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="44" fill="${colour}"/><circle cx="48" cy="48" r="37" fill="none" stroke="#fff" stroke-width="3" stroke-dasharray="2 5"/>` +
  `<text x="48" y="63" font-family="Georgia,serif" font-size="44" font-weight="bold" text-anchor="middle" fill="#fff">${mark}</text></svg>`)

/** Fills an empty database with the made-up group. Returns false when there are members already. */
export async function makeDemoTroop(db: Kysely<Database>, seal: Sealer): Promise<boolean> {
  if (Number((await db.selectFrom('member').select((eb) => eb.fn.countAll<string>().as('n')).executeTakeFirstOrThrow()).n) > 0) return false
  await db.transaction().execute(async (tx) => {
    // Youth, in their small groups; brothers and sisters share a family's address.
    const scouts: number[] = []
    let n = 0
    for (const [key, s] of Object.entries(YOUTH)) {
      const section = Number(key)
      const groups = await tx.insertInto('patrol').values(s.groups.map((name) => ({ name, section_id: section }))).returning('id').execute()
      for (const [i, first] of s.names.entries()) {
        const last = SURNAMES[n % SURNAMES.length]!
        // The last of each section has no small group yet, for the page that points that out.
        const patrol = i === s.names.length - 1 && section === SCOUTS ? null : groups[i % groups.length]!.id
        const role = i === 0 ? s.top : 'scout'
        const joined = `${2025 - (i % 3)}-09-0${(i % 7) + 2}`
        const m = await tx.insertInto('member').values({
          first_name: first, last_name: last, kind: 'youth', role, patrol_id: patrol, section_id: section, status: 'active',
          birthdate: `${s.born - (i % 3)}-${String((i * 5) % 12 + 1).padStart(2, '0')}-${String((i * 7) % 27 + 1).padStart(2, '0')}`, joined_on: joined, scouting_since: joined,
          photo_consent: i % 4 !== 0, uniform_size: ['YS', 'YM', 'YL', 'AS'][i % 4]!, membership_number: `D${String(1000 + n)}`, registration_status: 'Active',
          private_details: seal.seal([
            { kind: 'phone', label: 'Home', value: `555-01${String(n).padStart(2, '0')}` },
            { kind: 'address', label: '', value: `${10 + n} Sample Street, Demoville` },
            { kind: 'allergies', label: '', value: i % 5 === 0 ? 'Bee stings (made up for the demo)' : 'None' },
            ...(i % 6 === 0 ? [{ kind: 'diet', label: '', value: 'Vegetarian' }] : []),
          ]),
        }).returning('id').executeTakeFirstOrThrow()
        await tx.insertInto('member_section').values({ member_id: m.id, section_id: section, st_id: null, role, status: 'active', patrol_id: patrol, joined_on: joined, left_on: null }).execute()
        const family = `${last.toLowerCase()}.family@demo.example`
        await tx.insertInto('member_email').values({ member_id: m.id, email: family, private: false }).onConflict((oc) => oc.doNothing()).execute()
        await tx.insertInto('member_viewer').values({ member_id: m.id, email: family }).onConflict((oc) => oc.doNothing()).execute()
        if (section === SCOUTS) scouts.push(m.id)
        n++
      }
    }
    for (const [first, last, section, role] of LEADERS) {
      const m = await tx.insertInto('member').values({ first_name: first, last_name: last, kind: 'leader', role, section_id: section, status: 'active', joined_on: '2023-09-05', scouting_since: '2021-09-07', membership_number: `D${String(2000 + n++)}`, registration_status: 'Active' }).returning('id').executeTakeFirstOrThrow()
      await tx.insertInto('member_section').values({ member_id: m.id, section_id: section, st_id: null, role, status: 'active', patrol_id: null, joined_on: '2023-09-05', left_on: null }).execute()
    }

    // The visitor: a Scouter with every tick, so the switcher can show each role in turn.
    const visitor = await tx.insertInto('person').values({ email: DEMO_VISITOR, name: 'Demo visitor', role: 'leader' }).returning('id').executeTakeFirstOrThrow()
    await tx.insertInto('permission').values(PERMISSIONS.filter((p) => p !== 'studio').map((permission) => ({ person_id: visitor.id, permission }))).execute()
    await tx.insertInto('person').values([
      { email: 'maple.family@demo.example', name: 'Pat Maple', role: 'parent' },
      { email: 'commissioner@demo.example', name: 'Lee Brookside', role: 'commissioner' },
      { email: 'treasurer@demo.example', name: 'Sam Meadow', role: 'committee' },
    ]).execute()

    // Badges invented for the demo, with a plain crest each.
    await tx.insertInto('badge').values(BADGES.map((b) => ({
      id: b.id, name: b.name, short_name: b.name, type: b.type, category: 'Other', purpose: b.purpose, sections: b.sections,
      logic: b.needs.map((_, i) => i + 1).join('&'), image: crest(b.colour, b.mark), image_type: 'image/svg+xml',
    }))).execute()
    await tx.insertInto('requirement').values(BADGES.flatMap((b) => b.needs.map((text, i) => ({ id: `${b.id}.${i + 1}`, badge_id: b.id, code: String(i + 1), position: i + 1, text })))).execute()
    // Progress: everyone part of the way; a few finished and awarded, one of those not yet handed out.
    const forScouts = BADGES.filter((b) => b.sections.includes(SCOUTS))
    for (const [i, member_id] of scouts.entries()) {
      for (const [j, b] of forScouts.entries()) {
        const done = Math.min(b.needs.length, (i * 3 + j * 2) % (b.needs.length + 2))
        if (!done) continue
        await tx.insertInto('requirement_mark').values(b.needs.slice(0, done).map((_, k) => ({
          member_id, requirement_id: `${b.id}.${k + 1}`, state: 'done' as const, at: day(-(60 - k * 6 - j)), recorded_by: 'Morgan Fernleaf', recorded_by_person: null, st_outing_id: null,
        }))).execute()
        if (done === b.needs.length) await tx.insertInto('badge_award').values({ member_id, badge_id: b.id, at: day(-20 + j), recorded_by: 'Morgan Fernleaf', recorded_by_person: null, presented_on: (i + j) % 3 ? ymd(day(-14)) : null, presented_by: (i + j) % 3 ? 'Morgan Fernleaf' : '' }).execute()
      }
    }

    // A season behind them and a little ahead: weekly meetings, a hike and a camp, with who came.
    const past = async (title: string, kind: string, offset: number, more: Partial<{ nights: number; hikes: number; service_hours: number; location: string; areas: string[]; cost_youth_cents: number; ends: Date }> = {}) => {
      const starts = evening(offset)
      const { ends, ...rest } = more
      const e = await tx.insertInto('event').values({ title, kind, starts_at: starts, ends_at: ends ?? new Date(starts.getTime() + 2 * 3600000), location: 'Scout hall', section_id: SCOUTS, sections: [SCOUTS], signups_open: true, ...rest }).returning('id').executeTakeFirstOrThrow()
      const came = scouts.filter((_, i) => (i + Math.abs(offset)) % 5 !== 0)
      await tx.insertInto('event_signup').values(scouts.map((member_id) => ({ event_id: e.id, member_id, answer: came.includes(member_id) ? 'yes' as const : 'no' as const, st_section: null, st_status: null, recorded_by: 'Demo' }))).execute()
      if (offset < 0) {
        await tx.insertInto('event_attendance').values(came.map((member_id) => ({ event_id: e.id, member_id, st_section: null, source: 'tracker' as const }))).execute()
        await tx.updateTable('event').set({ roll_done_at: new Date(starts.getTime() + 3 * 3600000) }).where('id', '=', e.id).execute()
      }
      return { id: e.id, came }
    }
    const topics = ['Knots and lashings', 'Map and compass', 'First aid night', 'Stoves and cooking', 'Planning the winter camp', 'Games night']
    for (const [i, topic] of topics.entries()) await past(`Troop meeting: ${topic}`, 'Meeting', -42 + i * 7, { areas: [['outdoors', 'outdoors', 'active', 'outdoors', 'leadership', 'active'][i]!] })
    await past('Fall colours hike', 'Hike', -30, { hikes: 1, location: 'Sample Ridge Trail', areas: ['outdoors', 'active'], ends: new Date(evening(-30).getTime() + 5 * 3600000) })
    const camp = await past('Fall camp', 'Camp', -23, { nights: 2, location: 'Camp Sample', areas: ['outdoors', 'leadership'], cost_youth_cents: 4000, ends: evening(-21) })
    await past('Food bank sorting', 'Community Service', -12, { service_hours: 3, location: 'Demoville Food Bank', areas: ['citizenship'] })
    for (const i of [1, 2, 3]) await past(`Troop meeting: ${['Winter clothing', 'Sleds and shelters', 'Camp menus'][i - 1]}`, 'Meeting', i * 7 + 2)
    // Most families have paid for the fall camp; a few still owe.
    const paid = camp.came.filter((_, i) => i % 4 !== 0)
    if (paid.length) await tx.insertInto('payment').values(paid.map((member_id, i) => ({ member_id, event_id: camp.id, cents: 4000, method: i % 2 ? 'etransfer' as const : 'cash' as const, on_day: ymd(day(-25)), recorded_by: 'Sam Meadow', recorded_by_person: null, st_transaction_id: null }))).execute()
    await tx.insertInto('audit').values({ person_id: null, action: 'demo group made', detail: JSON.stringify({ members: n }) }).execute()
  })
  return true
}
