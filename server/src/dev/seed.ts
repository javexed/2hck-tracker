// Made-up members for trying the tracker on a laptop: no real person's details.
//   pnpm seed   (into DATABASE_URL from ../.env; refuses a database that has members)
import { connect } from '../db.js'
import { migrate } from '../migrate.js'
import { sealer } from '../crypto.js'
import { PERMISSIONS } from 'shared'

const db = connect(process.env.DATABASE_URL ?? '')
await migrate(db)
const seal = sealer(process.env.DATA_KEY ?? '')
if ((await db.selectFrom('member').select(db.fn.countAll().as('n')).executeTakeFirstOrThrow()).n !== '0') {
  console.log('this database already has members; nothing added')
  process.exit(1)
}

const patrols = await db.insertInto('patrol').values(['Otters', 'Ravens', 'Wolves'].map((name) => ({ name }))).returning(['id', 'name']).execute()
const first = ['Ari', 'Bea', 'Cal', 'Dev', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kit', 'Lou']
let n = 0
for (const name of first) {
  const patrol = patrols[n % 3]!
  const m = await db.insertInto('member').values({
    first_name: name, last_name: `Sample${n}`, kind: 'youth', role: n === 0 ? 'troop_leader' : 'scout', patrol_id: patrol.id,
    status: n === 11 ? 'moved_up' : 'active', birthdate: `201${n % 4 + 1}-0${(n % 9) + 1}-15`, joined_on: '2025-09-09', photo_consent: n % 3 !== 0,
    private_details: seal.seal([{ kind: 'phone', label: 'Home', value: `555-01${String(n).padStart(2, '0')}` }, { kind: 'allergies', label: '', value: n % 4 ? 'none' : 'Bee stings' }]),
  }).returning('id').executeTakeFirstOrThrow()
  await db.insertInto('member_email').values({ member_id: m.id, email: `family${n}@example.com`, private: false }).execute()
  await db.insertInto('member_viewer').values({ member_id: m.id, email: `family${n}@example.com` }).execute()
  n++
}
for (const [name, role] of [['Morgan', 'scouter'], ['Quinn', 'scouter'], ['Robin', 'contact_scouter']] as const)
  await db.insertInto('member').values({ first_name: name, last_name: 'Leader', kind: 'leader', role, joined_on: '2023-09-01' }).execute()
const leaderEmail = (process.env.DEV_EMAIL ?? 'leader@example.com').toLowerCase()
const leader = await db.insertInto('person').values({ email: leaderEmail, name: 'Dev Leader', role: 'leader' }).onConflict((oc) => oc.column('email').doUpdateSet({ role: 'leader' })).returning('id').executeTakeFirstOrThrow()
await db.insertInto('permission').values(PERMISSIONS.map((permission) => ({ person_id: leader.id, permission }))).onConflict((oc) => oc.doNothing()).execute()
await db.insertInto('person').values({ email: 'family1@example.com', name: 'Sample Parent', role: 'parent' }).onConflict((oc) => oc.doNothing()).execute()
console.log(`added ${patrols.length} patrols, ${first.length + 3} members, a leader login (${leaderEmail}) and a parent login (family1@example.com)`)
await db.destroy()
