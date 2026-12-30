// Seeing the tracker as someone else, for testing its pages. Off unless the
// server is started with VIEW_AS=on (or in development), and then only for a
// person with "administer". The stand-ins are people with addresses under
// test.invalid, a domain that can never be a real sign-in.
import type { ExpressionBuilder, Kysely } from 'kysely'
import { PERMISSIONS, effective, type Me, type Persona, type Permission } from 'shared'
import type { Database } from './db.js'
import { has, inSection, scouterTicks } from './rules.js'

const DOMAIN = 'test.invalid'

/** Fixed stand-ins: the Group Commissioner, and a leader with the least access. */
const FIXED: Record<string, { name: string; role: 'leader' | 'commissioner' | 'committee'; permissions: Permission[] }> = {
  // For the build only: every page at once. It goes when the switcher is turned off; to remove it sooner, take out this line and its entry in personas().
  debug: { name: 'Sees everything (test)', role: 'commissioner', permissions: PERMISSIONS.filter((p) => p !== 'tester' && p !== 'studio') },
  committee: { name: 'Group Committee (test)', role: 'committee', permissions: [] },
  commissioner: { name: 'Group Commissioner (test)', role: 'commissioner', permissions: [] },
  leader: { name: 'Senior Scouter (test)', role: 'leader', permissions: ['senior'] },
  'leader-basic': { name: 'Scouter (test)', role: 'leader', permissions: [] },
}

/** Those who administer, and anyone given "tester" for the build. */
export const mayViewAs = (real: Me | null, enabled: boolean) => enabled && !!real && (has(real, 'administer') || has(real, 'tester'))

/** Written only when it differs: several requests at once must not trip over each other. */
async function setPermissions(db: Kysely<Database>, id: number, permissions: Permission[]) {
  const now = (await db.selectFrom('permission').select('permission').where('person_id', '=', id).execute()).map((p) => p.permission).sort()
  if (now.join() === [...permissions].sort().join()) return
  await db.deleteFrom('permission').where('person_id', '=', id).execute()
  if (permissions.length) await db.insertInto('permission').values(permissions.map((permission) => ({ person_id: id, permission }))).onConflict((oc) => oc.doNothing()).execute()
}

async function standIn(db: Kysely<Database>, email: string, name: string, role: Me['role'], memberId: number | null = null) {
  return db.insertInto('person').values({ email, name, role, member_id: memberId })
    .onConflict((oc) => oc.column('email').doUpdateSet({ name, role, active: true, ...(memberId === null ? {} : { member_id: memberId }) }))
    .returning('id').executeTakeFirstOrThrow()
}

/** Who the key stands for, or null when it names no one. */
export async function resolvePersona(db: Kysely<Database>, key: string): Promise<Me | null> {
  const scouter = await scouterTicks(db)
  const fixed = FIXED[key]
  if (fixed) {
    const email = `${key}@${DOMAIN}`
    const { id } = await standIn(db, email, fixed.name, fixed.role)
    await setPermissions(db, id, fixed.permissions)
    return { id, email, name: fixed.name, role: fixed.role, permissions: effective(fixed.role, fixed.permissions, scouter) }
  }
  // Someone who signs in: a stand-in with their role, permissions and roster entry, seeing what their address sees.
  const person = /^person:(\d+)$/.exec(key)
  if (person) {
    const real = await db.selectFrom('person').select(['id', 'email', 'name', 'role', 'member_id']).where('id', '=', Number(person[1])).where('email', 'not like', `%@${DOMAIN}`).where('active', '=', true).executeTakeFirst()
    if (!real) return null
    const permissions = (await db.selectFrom('permission').select('permission').where('person_id', '=', real.id).execute()).map((p) => p.permission as Permission)
    const name = `${real.name} (test)`
    const { id } = await standIn(db, `person-${real.id}@${DOMAIN}`, name, real.role, real.member_id)
    await setPermissions(db, id, permissions)
    return { id, email: real.email, name, role: real.role, permissions: effective(real.role, permissions, scouter) }
  }
  // A leader on the roster who has no sign-in yet: as they would start.
  const leader = /^leader:(\d+)$/.exec(key)
  if (leader) {
    const member = await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('id', '=', Number(leader[1])).where('kind', '=', 'leader').executeTakeFirst()
    if (!member) return null
    const name = `${member.first_name} ${member.last_name} (test)`.replace(/\s+/g, ' ')
    const { id } = await standIn(db, `leader-${member.id}@${DOMAIN}`, name, 'leader', member.id)
    await setPermissions(db, id, [])
    return { id, email: `leader-${member.id}@${DOMAIN}`, name, role: 'leader', permissions: effective('leader', [], scouter) }
  }
  const youth = /^youth:(\d+)$/.exec(key)
  if (youth) {
    const member = await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('id', '=', Number(youth[1])).where('kind', '=', 'youth').executeTakeFirst()
    if (!member) return null
    const email = `youth-${member.id}@${DOMAIN}`
    const name = `${member.first_name} ${member.last_name} (test)`.replace(/\s+/g, ' ')
    const { id } = await standIn(db, email, name, 'youth', member.id)
    return { id, email, name, role: 'youth', permissions: [] }
  }
  // A family: the stand-in is its own person, but sees what the family's address sees.
  const family = /^family:(.+)$/.exec(key)
  if (family) {
    const familyEmail = family[1]!.toLowerCase()
    const kids = await db.selectFrom('member_viewer').innerJoin('member', 'member.id', 'member_viewer.member_id')
      .select(['member.first_name']).where('member_viewer.email', '=', familyEmail).orderBy('member.first_name').execute()
    if (!kids.length) return null
    const name = `Parent of ${kids.map((k) => k.first_name).join(', ')} (test)`
    const { id } = await standIn(db, `family-${hash(familyEmail)}@${DOMAIN}`, name, 'parent')
    return { id, email: familyEmail, name, role: 'parent', permissions: [] }
  }
  return null
}

function hash(s: string) {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return h.toString(36)
}

/** Everyone the switcher offers: with a section, only that section's families, youth and leaders (the list is long otherwise). */
export async function personas(db: Kysely<Database>, realId?: number, section?: number): Promise<Persona[]> {
  const here = (eb: ExpressionBuilder<Database, 'member'>) => (section ? inSection(db, section)(eb) : eb.val(true))
  const viewers = await db.selectFrom('member_viewer').innerJoin('member', 'member.id', 'member_viewer.member_id')
    .select(['member_viewer.email', 'member.id', 'member.first_name', 'member.last_name']).where('member.kind', '=', 'youth').where('member.status', '=', 'active').where(here)
    .orderBy('member.last_name').orderBy('member.first_name').execute()
  const families = new Map<string, string[]>()
  for (const v of viewers) families.set(v.email, [...(families.get(v.email) ?? []), `${v.first_name} ${v.last_name}`.trim()])
  const youth = await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('kind', '=', 'youth').where('status', '=', 'active').where(here)
    .orderBy('last_name').orderBy('first_name').execute()

  // The roles first: one stand-in for each. A parent and a youth are a sample family and its first scout.
  const list: Persona[] = [
    { key: 'debug', name: 'Debug: sees everything', group: 'Roles' },
    { key: 'leader', name: 'Senior Scouter', group: 'Roles' },
    { key: 'leader-basic', name: 'Scouter', group: 'Roles' },
    { key: 'commissioner', name: 'Group Commissioner', group: 'Roles' },
    { key: 'committee', name: 'Group Committee', group: 'Roles' },
  ]
  const sample = viewers[0]
  if (sample) list.push({ key: `family:${sample.email}`, name: 'Parent', group: 'Roles' }, { key: `youth:${sample.id}`, name: 'Youth', group: 'Roles' })
  else if (youth[0]) list.push({ key: `youth:${youth[0].id}`, name: 'Youth', group: 'Roles' })

  // Then anyone in particular: the leaders and the commissioner who sign in, families, youth.
  const ROLE = { leader: 'Leader', commissioner: 'Group Commissioner', committee: 'Group Committee' } as const
  const signedUp = await db.selectFrom('person').select(['id', 'name', 'role', 'member_id']).where('role', 'in', ['leader', 'commissioner', 'committee']).where('email', 'not like', `%@${DOMAIN}`).where('active', '=', true).orderBy('role', 'desc').orderBy('name').execute()
  const inHere = new Set(section ? (await db.selectFrom('member').select('id').where(here).execute()).map((m) => m.id) : [])
  for (const p of signedUp) if (p.id !== realId && (!section || !p.member_id || inHere.has(p.member_id))) list.push({ key: `person:${p.id}`, name: `${p.name} (${ROLE[p.role as keyof typeof ROLE]})`, group: 'A particular leader' })
  // And the leaders on the roster who cannot sign in yet.
  const withSignIn = new Set((await db.selectFrom('person').select('member_id').where('member_id', 'is not', null).where('email', 'not like', `%@${DOMAIN}`).execute()).map((p) => p.member_id))
  const rosterLeaders = await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('kind', '=', 'leader').where('status', '=', 'active').where(here).orderBy('last_name').orderBy('first_name').execute()
  for (const m of rosterLeaders) if (!withSignIn.has(m.id)) list.push({ key: `leader:${m.id}`, name: `${m.first_name} ${m.last_name} (no sign-in yet)`.replace(/\s+/g, ' '), group: 'A particular leader' })
  const named = new Set<string>()
  for (const [email, kids] of families) if (!named.has(kids.join())) named.add(kids.join()), list.push({ key: `family:${email}`, name: `Parent of ${kids.join(', ')}`, group: 'A particular family' })
  for (const y of youth) list.push({ key: `youth:${y.id}`, name: `${y.first_name} ${y.last_name}`.trim(), group: 'A particular youth' })
  return list
}
