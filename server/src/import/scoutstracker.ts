// Reads a ScoutsTracker copy (made by the scraper; see the project notes) into
// the badge catalogue and the roster: patrols, members with their sealed private details, email
// addresses, and which family addresses may see which members. Matched on
// ScoutsTracker's ids, so running it again (the final February copy) updates
// rather than duplicates. Prints counts only: never names or details.
//
//   DATABASE_URL=… DATA_KEY=… tsx src/import/scoutstracker.ts [--catalogue-only] <copy folder>
import { readFile } from 'node:fs/promises'
import type { Kysely, Transaction } from 'kysely'
import type { MemberRole, PrivateDetail } from 'shared'
import { connect, type Database } from '../db.js'
import { migrate } from '../migrate.js'
import { sealer, type Sealer } from '../crypto.js'
import { addPictureFiles, importCatalogue } from './catalogue.js'
import { importProgress } from './progress.js'
import { importEvents } from './events.js'

type Kind = 'youth' | 'leader' | 'parent' | 'other'
type Status = 'active' | 'unknown' | 'moved_up' | 'withdrawn' | 'transferred'
// ScoutsTracker numbers its roles differently in each section; the role's key is the same everywhere.
const ROLE_KEYS: Record<string, [MemberRole, Kind]> = {
  genericyouth: ['scout', 'youth'],
  alphayouth: ['troop_leader', 'youth'],
  parent: ['parent', 'parent'],
  friend: ['friend', 'youth'],
  helper: ['other', 'other'],
  genericleader: ['scouter', 'leader'],
  alphaleader: ['contact_scouter', 'leader'],
  u18: ['u18_scouter', 'youth'],
  other: ['other', 'other'],
}
// The Group account's own roles (a section's representative, the registrar and so on): committee members.
const GROUP_ROLE: [MemberRole, Kind] = ['other', 'other']
export const SECTION_KEYS = ['beavers', 'cubs', 'scouts', 'venturers', 'rovers', 'group'] as const
export type SectionKey = (typeof SECTION_KEYS)[number]
const STATUSES = { 0: 'unknown', 1: 'active', 2: 'moved_up', 3: 'withdrawn', 4: 'transferred' } as const
const DETAIL_KINDS = new Set(['phone', 'address', 'healthnotes', 'allergies', 'diet'])

/** A ScoutsTracker timestamp (milliseconds) as the day it falls on in Toronto. */
export function day(ms: unknown): string | null {
  if (typeof ms !== 'number' || ms <= 0) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
}

/** ScoutsTracker keeps details as [kind, label, value]; an address's value is a JSON list of lines. */
export function details(raw: unknown): PrivateDetail[] {
  if (!Array.isArray(raw)) return []
  const out: PrivateDetail[] = []
  for (const entry of raw) {
    if (!Array.isArray(entry) || !DETAIL_KINDS.has(entry[0])) continue
    let value = String(entry[2] ?? '').trim()
    if (entry[0] === 'address' && value.startsWith('[')) {
      try {
        value = (JSON.parse(value) as unknown[]).map((l) => String(l ?? '').trim()).filter(Boolean).join('\n')
      } catch { /* keep as written */ }
    }
    if (!value) continue
    out.push({ kind: entry[0], label: String(entry[1] ?? '').trim().slice(0, 80), value: value.slice(0, 2000) })
  }
  return out
}

interface StMember { teams?: { patrolid?: number }[]; memberid: number; personid?: number; firstname?: string; lastname?: string; role: number; status: number; patrolid: number | null; birthdate?: number; entrydate?: number; exitdate?: number; scoutingdate?: number; externalid?: string | null; photoconsent?: boolean; details?: unknown }

/** Whether a kind of member is a grown-up's record. One person has at most one youth record and one adult record. */
const adult = (kind: Kind) => kind !== 'youth'

interface Stay { section_id: number; role: string; status: Status; patrol_id: number | null; joined_on: string | null; left_on: string | null; position: number }
/**
 * Which of a member's stays is where they are now: a current one before a past
 * one; among current ones a real place before the Group and before helping as
 * an under-18 Scouter, then the most senior section; among past ones the latest.
 */
export function currentStay<T extends Stay>(stays: T[]): T | undefined {
  const rank = (s: T) => [
    s.status === 'active' ? 1 : 0,
    s.section_id === GROUP ? 0 : 1,
    s.role === 'u18_scouter' ? 0 : 1,
    s.status === 'active' ? s.position : Date.parse(s.left_on ?? s.joined_on ?? '1970-01-01') / 1e10,
    s.position,
  ]
  return [...stays].sort((a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i]! - x[i]!; return 0 })[0]
}
const GROUP = 6

export async function importCopy(db: Kysely<Database>, seal: Sealer, folder: string, sectionKey: SectionKey = 'scouts') {
  const tables = JSON.parse(await readFile(`${folder}/tables.json`, 'utf8'))
  await addPictureFiles(tables, folder)
  const members: Record<string, StMember> = JSON.parse(await readFile(`${folder}/members-decrypted.json`, 'utf8'))
  const globals: Record<string, unknown> = JSON.parse(await readFile(`${folder}/globals.json`, 'utf8'))
  const report: Record<string, number> = {}
  const count = (k: string, n = 1) => (report[k] = (report[k] ?? 0) + n)
  const roleKeys = new Map<number, string>(((tables.Roles ?? []) as { roleid: number; key: string }[]).map((r) => [r.roleid, r.key]))

  // Given a transaction (the IT page's import: every section or none), it joins it.
  const within = <T>(fn: (tx: Transaction<Database>) => Promise<T>) => (db.isTransaction ? fn(db as Transaction<Database>) : db.transaction().execute(fn))
  await within(async (tx) => {
    const section = await tx.selectFrom('section').selectAll().where('key', '=', sectionKey).executeTakeFirstOrThrow()
    const positions = new Map((await tx.selectFrom('section').select(['id', 'position']).execute()).map((x) => [x.id, x.position]))
    const roleOf = (m: StMember): [MemberRole, Kind] | undefined => (section.id === GROUP ? GROUP_ROLE : ROLE_KEYS[roleKeys.get(m.role) ?? ''])

    // The badge catalogue first: progress refers to it. The Group account has no badges of its own.
    if (section.id !== GROUP) {
      const catalogue = await importCatalogue(tx, tables, section.id)
      count('badges', catalogue.badges)
      count('badge images', catalogue.images)
      count('requirements', catalogue.requirements)
    }

    // Small groups (lodges, lairs, patrols, teams). ScoutsTracker's "Unassigned" (id 0) is no group at all.
    const patrolIds = new Map<number, number>()
    const home = new Set<number>()
    for (const p of Object.values(tables.Patrols ?? {}) as { patrolid: number; name: string; ishome?: boolean }[]) {
      if (p?.ishome) home.add(p.patrolid)
      if (!p?.patrolid || !p.name?.trim()) continue
      let name = p.name.trim()
      const clash = await tx.selectFrom('patrol').select('st_id').where('section_id', '=', section.id).where('name', '=', name).executeTakeFirst()
      if (clash && clash.st_id !== String(p.patrolid)) name = `${name} (${p.patrolid})`
      const row = await tx.insertInto('patrol').values({ st_id: String(p.patrolid), name, section_id: section.id })
        .onConflict((oc) => oc.column('st_id').doUpdateSet({ name })).returning('id').executeTakeFirstOrThrow()
      patrolIds.set(p.patrolid, row.id)
      count('small groups')
    }

    // Their small group: the one named on the record, else the first team they are in that is a home group, else any team.
    const usesGroups = Object.values(members).some((m) => !!m.patrolid && patrolIds.has(m.patrolid))
    const smallGroup = (m: StMember) => {
      const teams = (m.teams ?? []).map((t) => Number(t.patrolid)).filter((id) => patrolIds.has(id))
      if (m.patrolid && patrolIds.has(m.patrolid)) return m.patrolid
      // Only where the section keeps its small groups as teams (Beavers): where it uses the group itself, none means none.
      return usesGroups ? -1 : (teams.find((id) => home.has(id)) ?? teams[0] ?? -1)
    }

    // Members. A person here before, in this section or another, keeps their one record: this copy adds or updates their stay.
    const memberIds = new Map<number, number>()
    const fromRegister = await tx.selectFrom('member').select(['id', 'membership_number']).where('registration_seen_on', 'is not', null).execute()
    const seenByMyScouts = new Set(fromRegister.map((x) => x.id))
    const numbers = new Map(fromRegister.map((x) => [x.id, x.membership_number]))
    for (const m of Object.values(members)) {
      const role = roleOf(m)
      if (!role) { count('members skipped: unknown role'); continue }
      const status: Status = STATUSES[m.status as keyof typeof STATUSES] ?? 'unknown'
      const priv = details(m.details)
      const stay = {
        section_id: section.id, role: role[0], status,
        patrol_id: patrolIds.get(smallGroup(m)) ?? null,
        joined_on: day(m.entrydate), left_on: status === 'active' ? null : day(m.exitdate),
      }
      const personal = {
        first_name: (m.firstname ?? '').trim() || '(no name)',
        last_name: (m.lastname ?? '').trim(),
        birthdate: day(m.birthdate),
        scouting_since: day(m.scoutingdate),
        membership_number: m.externalid?.trim() || null,
        photo_consent: !!m.photoconsent,
        private_details: priv.length ? seal.seal(priv) : null,
        st_person_id: m.personid ? String(m.personid) : null,
      }
      const known = await tx.selectFrom('member_section').select(['id', 'member_id']).where('st_id', '=', String(m.memberid)).executeTakeFirst()
      let memberId = known?.member_id
      if (!memberId && m.personid) {
        const same = await tx.selectFrom('member').select(['id', 'kind']).where('st_person_id', '=', String(m.personid)).execute()
        memberId = same.find((x) => adult(x.kind) === adult(role[1]))?.id
        if (memberId) count('members joined to a record from another section')
      }
      if (!memberId) {
        memberId = (await tx.insertInto('member').values({ st_id: String(m.memberid), kind: role[1], ...stay, ...personal }).returning('id').executeTakeFirstOrThrow()).id
        count('members: new')
      }
      if (known) await tx.updateTable('member_section').set(stay).where('id', '=', known.id).execute()
      else {
        // A stay added by hand in the tracker (no ScoutsTracker id yet) is this one: it is taken over, not doubled.
        const byHand = await tx.selectFrom('member_section').select('id').where('member_id', '=', memberId).where('section_id', '=', section.id).where('st_id', 'is', null).executeTakeFirst()
        if (byHand) await tx.updateTable('member_section').set({ st_id: String(m.memberid), ...stay }).where('id', '=', byHand.id).execute()
        else await tx.insertInto('member_section').values({ member_id: memberId, st_id: String(m.memberid), ...stay }).execute()
      }

      // Where they are now decides what the record shows; this copy's details are used when this is that place.
      const stays = await tx.selectFrom('member_section').selectAll().where('member_id', '=', memberId).execute()
      const now = currentStay(stays.map((x) => ({ ...x, position: positions.get(x.section_id) ?? 0 })))!
      const here = now.st_id === String(m.memberid)
      // In the Group only: a committee member, outside every section's counts. Otherwise what they are where they are now.
      const kind: Kind = now.section_id === GROUP ? 'other' : here ? role[1] : (await tx.selectFrom('member').select('kind').where('id', '=', memberId).executeTakeFirstOrThrow()).kind
      await tx.updateTable('member').set({
        section_id: now.section_id, role: now.role as MemberRole, status: now.status, patrol_id: now.patrol_id, joined_on: now.joined_on, left_on: now.left_on,
        kind: here || now.section_id === GROUP ? kind : undefined, ...(here ? personal : {}), updated_at: new Date(),
      }).where('id', '=', memberId).execute()
      // A number MyScouts has given (import/myscouts.ts) is the register's own: this copy does not replace it.
      if (here && seenByMyScouts.has(memberId) && numbers.get(memberId) !== personal.membership_number) {
        await tx.updateTable('member').set({ membership_number: numbers.get(memberId) ?? null }).where('id', '=', memberId).execute()
        count('membership numbers kept from MyScouts')
      }
      memberIds.set(m.memberid, memberId)
      count(`stays: ${role[1]}`)
      if (priv.length) count('members with private details')
      if (m.patrolid && m.patrolid > 0 && !patrolIds.has(smallGroup(m))) count('members whose small group was not found')
    }

    // Email addresses and family links.
    // Added to what is there: a person's addresses come from every section they have been in.
    for (const c of (tables.Contacts ?? []) as { memberid: number; email: string; isprivate: boolean }[]) {
      const id = memberIds.get(c.memberid)
      const email = c.email?.trim().toLowerCase()
      if (!id || !email) continue
      await tx.insertInto('member_email').values({ member_id: id, email, private: !!c.isprivate }).onConflict((oc) => oc.doNothing()).execute()
      count('email addresses')
    }
    const logins = tables.Logins ?? {}
    for (const a of (tables.Access ?? []) as { loginid: number; memberid: number }[]) {
      const login = logins[a.loginid] ?? Object.values(logins).find((l) => (l as { loginid: number }).loginid === a.loginid)
      const id = memberIds.get(a.memberid)
      const email = (login as { email?: string; role?: string } | undefined)?.email?.trim().toLowerCase()
      // Leaders' own logins see everything through their permissions; these links are for families.
      if (!id || !email || (login as { role?: string }).role !== 'p') continue
      await tx.insertInto('member_viewer').values({ member_id: id, email }).onConflict((oc) => oc.doNothing()).execute()
      count('family links')
    }

    // Progress, keyed by personid, goes to the person's youth record (a youth who
    // became a leader has two records).
    const memberByPerson = new Map<string, number>()
    const sorted = Object.values(members).sort((a, b) => Number(roleOf(b)?.[1] === 'youth') - Number(roleOf(a)?.[1] === 'youth'))
    for (const m of sorted) {
      const id = memberIds.get(m.memberid)
      if (m.personid && id && !memberByPerson.has(String(m.personid))) memberByPerson.set(String(m.personid), id)
    }
    for (const [k, n] of Object.entries(await importProgress(tx, globals, memberByPerson))) count(k, n)
    for (const [k, n] of Object.entries(await importEvents(tx, globals, memberIds, seal, section.id))) count(k, n)
  })
  return report
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const catalogueOnly = process.argv.includes('--catalogue-only')
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const folder = args.pop()
  const key = (args.pop() ?? 'scouts') as SectionKey
  if (!folder || !SECTION_KEYS.includes(key)) throw new Error(`usage: scoutstracker.ts [--catalogue-only] [${SECTION_KEYS.join('|')}] <copy folder>`)
  const db = connect(process.env.DATABASE_URL ?? '')
  await migrate(db)
  const catalogueTables = catalogueOnly ? JSON.parse(await readFile(`${folder}/tables.json`, 'utf8')) : null
  if (catalogueTables) await addPictureFiles(catalogueTables, folder)
  const report = catalogueTables
    ? await importCatalogue(db, catalogueTables, (await db.selectFrom('section').select('id').where('key', '=', key).executeTakeFirstOrThrow()).id)
    : await importCopy(db, sealer(process.env.DATA_KEY ?? ''), folder, key)
  for (const [k, n] of Object.entries(report).sort()) console.log(`${String(n).padStart(5)}  ${k}`)
  await db.destroy()
}
