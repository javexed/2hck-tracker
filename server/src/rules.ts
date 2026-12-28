// Who may see and change what. Every route asks here; nothing decides on its own.
import { sql, type ExpressionBuilder, type Kysely } from 'kysely'
import type { Me, Permission, Section } from 'shared'
import { approves, staff, SCOUTS_SECTION } from 'shared'
import type { Database } from './db.js'

export const has = (me: Me, permission: Permission) => me.permissions.includes(permission)

/** The section a request is about. */
export const sectionOf = (me: Me) => me.section ?? SCOUTS_SECTION

/**
 * The sections someone may look at: all of them for those who administer, the Commissioner and the
 * Committee; a Scouter's own (where they have a current stay); a family's, where its youth are.
 */
/** The sections someone is on the roster of: where each of these members is now, and every current stay. */
async function sectionsOf(db: Kysely<Database>, members: number[]): Promise<Set<number>> {
  const ids = new Set<number>()
  if (!members.length) return ids
  for (const m of await db.selectFrom('member').select('section_id').where('id', 'in', members).execute()) ids.add(m.section_id)
  for (const s of await db.selectFrom('member_section').select('section_id').where('member_id', 'in', members).where('status', '=', 'active').execute()) ids.add(s.section_id)
  return ids
}

/** The sections a Scouter works in: those their own record is in. None when no record is linked to the sign-in. */
export async function rosterSections(db: Kysely<Database>, me: Me): Promise<number[]> {
  if (!staff(me.role)) return []
  const self = (await db.selectFrom('person').select('member_id').where('id', '=', me.id).executeTakeFirst())?.member_id
  return self ? [...(await sectionsOf(db, [self]))] : []
}

export async function sectionsFor(db: Kysely<Database>, me: Me): Promise<Section[]> {
  const all = (await db.selectFrom('section').selectAll().orderBy('position').execute())
    .map((s) => ({ id: s.id, key: s.key, name: s.name, unit: s.unit, youth: s.youth, smallGroup: s.small_group, youthSuggest: s.youth_suggest }))
  if (has(me, 'administer') || approves(me.role)) return all
  // A Scouter works in their own sections; being a parent of a youth elsewhere does not make them a Scouter there.
  const working = await rosterSections(db, me)
  const ids = staff(me.role) ? new Set(working) : await sectionsOf(db, [...(await ownMemberIds(db, me))])
  const mine = all.filter((s) => ids.has(s.id))
  return mine.length ? mine : all.filter((s) => s.id === SCOUTS_SECTION)
}

/** The sections of a Scouter's own youth: their events are theirs to answer for, whatever section is in view. */
export async function familySections(db: Kysely<Database>, me: Me): Promise<number[]> {
  const own = [...(await ownMemberIds(db, me))]
  if (!own.length) return []
  return [...new Set((await db.selectFrom('member').select('section_id').where('id', 'in', own).where('kind', '=', 'youth').where('status', '=', 'active').execute()).map((m) => m.section_id))]
}

/** Sets the section in view: the one asked for when allowed, else the person's own, else the first allowed. */
export async function placeIn(db: Kysely<Database>, me: Me, asked: unknown): Promise<Me> {
  const sections = await sectionsFor(db, me)
  const allowed = (id: number | null | undefined) => sections.some((s) => s.id === id)
  const own = (await db.selectFrom('person').innerJoin('member', 'member.id', 'person.member_id').select('member.section_id').where('person.id', '=', me.id).executeTakeFirst())?.section_id
  const wanted = Number(asked)
  const section = allowed(wanted) ? wanted : allowed(own) ? own! : allowed(SCOUTS_SECTION) ? SCOUTS_SECTION : (sections[0]?.id ?? SCOUTS_SECTION)
  return { ...me, section, sections }
}

/** After a member's record changes: their stay in the section they are in now says the same (role, status, small group, dates). */
export async function syncStay(db: Kysely<Database>, memberId: number) {
  const m = await db.selectFrom('member').select(['section_id', 'role', 'status', 'patrol_id', 'joined_on', 'left_on']).where('id', '=', memberId).executeTakeFirst()
  if (!m) return
  const { section_id, ...stay } = m
  const here = await db.selectFrom('member_section').select('id').where('member_id', '=', memberId).where('section_id', '=', section_id).orderBy('id', 'desc').executeTakeFirst()
  if (here) await db.updateTable('member_section').set(stay).where('id', '=', here.id).execute()
  else await db.insertInto('member_section').values({ member_id: memberId, section_id, st_id: null, ...stay }).execute()
}

/** Members of a section: those whose place is there now, and anyone with a current stay there (a Scouter in two sections). */
export const inSection = (db: Kysely<Database>, section: number | number[]) => (eb: ExpressionBuilder<Database, 'member'>) => {
  const ids = [section].flat()
  return eb.or([eb('member.section_id', 'in', ids), eb('member.id', 'in', db.selectFrom('member_section').select('member_id').where('section_id', 'in', ids).where('status', '=', 'active'))])
}

/**
 * Which of these members the person may act on: those in their own sections, or in the extra ones given (an event's).
 * A member's number in the body of a request is checked like one in an address. With adultsToo, leaders and other
 * adults pass whatever their section, since they come to each other's events.
 */
export async function membersWithin(db: Kysely<Database>, me: Me, ids: number[], extra: number[] = [], adultsToo = false): Promise<number[]> {
  const sections = [...new Set([...(me.sections ?? []).map((s) => s.id), ...extra])]
  if (!ids.length || (!sections.length && !adultsToo)) return []
  const rows = await db.selectFrom('member').select('id').where('id', 'in', ids)
    .where((eb) => eb.or([...(sections.length ? [inSection(db, sections)(eb)] : []), ...(adultsToo ? [eb('kind', '!=', 'youth')] : [])])).execute()
  return rows.map((m) => m.id)
}

/** The sections whose events someone sees: the one in view for Scouters; all of a family's at once. */
export const eventSections = (me: Me) => (staff(me.role) || !me.sections?.length ? [sectionOf(me)] : me.sections.map((s) => s.id))
/** Events on any of these sections' calendars. */
export const onCalendars = (sections: number[]) => sql<boolean>`event.sections && ${sql.val(sections)}::integer[]`

/** Leaders with "basic" (or "administer") see the whole roster; so do the commissioner and the committee when given it. */
export const seesRoster = (me: Me) => staff(me.role) && (has(me, 'basic') || has(me, 'administer'))

/** Roster changes: adding, editing, patrols. */
export const editsRoster = (me: Me) => has(me, 'administer')

/** The members someone who doesn't see the roster may see: those linked to their address, and themself. */
export async function ownMemberIds(db: Kysely<Database>, me: Me): Promise<Set<number>> {
  const viewed = await db.selectFrom('member_viewer').select('member_id').where('email', '=', me.email).execute()
  const self = await db.selectFrom('person').select('member_id').where('id', '=', me.id).executeTakeFirst()
  const ids = new Set(viewed.map((v) => v.member_id))
  if (self?.member_id) ids.add(self.member_id)
  return ids
}

/** Medical and contact details: leaders with "private", and a family for its own members. */
export async function seesPrivate(db: Kysely<Database>, me: Me, memberId: number): Promise<boolean> {
  if (staff(me.role) && has(me, 'private')) return true
  if (me.role === 'leader') return false
  return (await ownMemberIds(db, me)).has(memberId)
}

export async function audit(db: Kysely<Database>, me: Me | null, action: string, detail: Record<string, unknown> = {}) {
  await db.insertInto('audit').values({ person_id: me?.id ?? null, action, detail: JSON.stringify(detail) }).execute()
}

/** Signing off requirements, awarding badges, tallies: leaders with "badges". */
export const signsOff = (me: Me) => staff(me.role) && has(me, 'badges')

/** Marking "ready for review": the member's own family (and the youth themself). */
export async function marksReady(db: Kysely<Database>, me: Me, memberId: number) {
  return signsOff(me) || (await ownMemberIds(db, me)).has(memberId)
}

/** Creating and changing events, taking attendance: leaders with "schedule". */
export const schedules = (me: Me) => staff(me.role) && has(me, 'schedule')

/** Events marked leaders only: every leader, the commissioner and the committee see them; families and youth do not. */
export const seesLeaderEvents = (me: Me) => me.role === 'leader' || approves(me.role)

/** Approving activity forms: the Group Commissioner. */
export const decidesForms = (me: Me) => approves(me.role)
/** Who may see activity forms: leaders who see the roster or run the calendar, and commissioners. */
export const seesForms = (me: Me) => decidesForms(me) || seesRoster(me) || schedules(me)

/** Writing to the troop by email and text: leaders with "messages". */
export const sendsMessages = (me: Me) => staff(me.role) && has(me, 'messages')
/** The commissioner and the committee write to the Scouters and to each other, never to youth or families. */
export const SCOUTER_AUDIENCES = ['leaders', 'group', 'scouters']
export const writesTo = (me: Me, audience: string) => sendsMessages(me) || (approves(me.role) && SCOUTER_AUDIENCES.includes(audience))
/** Incidents are read by leaders who see the roster, the commissioner and the committee; any leader records one. */
export const seesIncidents = (me: Me) => seesRoster(me) || approves(me.role)
