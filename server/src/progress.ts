// One member's progress: what is done, by sign-off or by the catalogue's rules.
import type { Kysely } from 'kysely'
import type { Database } from './db.js'
import { codes, evaluate, parse, type Rule } from './logic.js'

export interface CatalogueBadge { id: string; name: string; short_name: string; type: string; oas_skill: string | null; oas_stage: number | null; logic: string; has_image: boolean }
export interface CatalogueRequirement { id: string; badge_id: string; code: string; counts: boolean; sub_logic: string; auto_logic: string }
export interface Mark { st_outing_id?: string | null; event_id?: number | null; requirement_id: string; state: 'done' | 'ready' | 'claimed'; at: Date; recorded_by: string; notes: string }
export interface Award { badge_id: string; at: Date; recorded_by: string; notes: string; presented_on?: string | Date | null; presented_by?: string }
export interface TallyEntry { id?: number; source?: string; st_outing_id?: string | null; event_id?: number | null; requirement_id: string; kind: 'set' | 'add'; amount: string; at: Date; recorded_by: string; notes: string }

export interface Catalogue { badges: Map<string, CatalogueBadge>; requirements: Map<string, CatalogueRequirement>; byBadge: Map<string, CatalogueRequirement[]> }

export async function loadCatalogue(db: Kysely<Database>): Promise<Catalogue> {
  const badges = await db.selectFrom('badge')
    .select(['id', 'name', 'short_name', 'type', 'oas_skill', 'oas_stage', 'logic', (eb) => eb('image', 'is not', null).as('has_image')])
    .where('retired', '=', false).execute()
  const requirements = await db.selectFrom('requirement').select(['id', 'badge_id', 'code', 'counts', 'sub_logic', 'auto_logic']).orderBy('position').execute()
  const byBadge = new Map<string, CatalogueRequirement[]>()
  for (const r of requirements) byBadge.set(r.badge_id, [...(byBadge.get(r.badge_id) ?? []), r])
  return { badges: new Map(badges.map((b) => [b.id, { ...b, has_image: !!b.has_image }])), requirements: new Map(requirements.map((r) => [r.id, r])), byBadge }
}

export async function loadRecords(db: Kysely<Database>, memberId: number) {
  const [marks, awards, tallies] = await Promise.all([
    db.selectFrom('requirement_mark').select(['requirement_id', 'state', 'at', 'recorded_by', 'notes', 'st_outing_id', 'event_id']).where('member_id', '=', memberId).execute(),
    db.selectFrom('badge_award').select(['badge_id', 'at', 'recorded_by', 'notes', 'presented_on', 'presented_by']).where('member_id', '=', memberId).execute(),
    db.selectFrom('tally_entry').select(['id', 'source', 'st_outing_id', 'event_id', 'requirement_id', 'kind', 'amount', 'at', 'recorded_by', 'notes']).where('member_id', '=', memberId).orderBy('at').orderBy('id').execute(),
  ])
  return { marks, awards, tallies }
}

/** The same records for many members at once, each member's on their own. */
export async function loadManyRecords(db: Kysely<Database>, memberIds: number[]) {
  const by = new Map<number, { marks: Mark[]; awards: Award[]; tallies: TallyEntry[] }>(memberIds.map((id) => [id, { marks: [], awards: [], tallies: [] }]))
  if (!memberIds.length) return by
  const [marks, awards, tallies] = await Promise.all([
    db.selectFrom('requirement_mark').select(['member_id', 'requirement_id', 'state', 'at', 'recorded_by', 'notes', 'st_outing_id', 'event_id']).where('member_id', 'in', memberIds).execute(),
    db.selectFrom('badge_award').select(['member_id', 'badge_id', 'at', 'recorded_by', 'notes', 'presented_on', 'presented_by']).where('member_id', 'in', memberIds).execute(),
    db.selectFrom('tally_entry').select(['member_id', 'id', 'source', 'st_outing_id', 'event_id', 'requirement_id', 'kind', 'amount', 'at', 'recorded_by', 'notes']).where('member_id', 'in', memberIds).orderBy('at').orderBy('id').execute(),
  ])
  for (const m of marks) by.get(m.member_id)!.marks.push(m)
  for (const a of awards) by.get(a.member_id)!.awards.push(a)
  for (const t of tallies) by.get(t.member_id)!.tallies.push(t)
  return by
}

/** Set replaces the total, add adds to it, in the order they happened. */
export function tallyTotal(entries: Pick<TallyEntry, 'kind' | 'amount'>[]) {
  let total = 0
  for (const e of entries) total = e.kind === 'set' ? Number(e.amount) : total + Number(e.amount)
  return Math.round(total * 100) / 100
}

export function progressOf(cat: Catalogue, records: { marks: Mark[]; awards: Award[]; tallies: TallyEntry[] }) {
  const marks = new Map(records.marks.map((m) => [m.requirement_id, m]))
  const awards = new Map(records.awards.map((a) => [a.badge_id, a]))
  const tallies = new Map<string, TallyEntry[]>()
  for (const t of records.tallies) tallies.set(t.requirement_id, [...(tallies.get(t.requirement_id) ?? []), t])

  const rules = new Map<string, Rule | null>()
  const rule = (text: string) => {
    if (!rules.has(text)) rules.set(text, parse(text))
    return rules.get(text)!
  }
  const reqMemo = new Map<string, boolean>()
  const badgeMemo = new Map<string, boolean>()
  const busy = new Set<string>()
  let stages: number | undefined

  const tally = (id: string) => tallyTotal(tallies.get(id) ?? [])

  function atom(a: string, badgeId?: string): boolean {
    let m: RegExpExecArray | null
    if ((m = /^requirement:(.+)$/.exec(a))) return requirementDone(m[1]!)
    if ((m = /^tally:(.+)-(\d+(?:\.\d+)?)$/.exec(a))) return tally(m[1]!) >= Number(m[2])
    if ((m = /^stagescount:(\d+)$/.exec(a))) return stagesComplete() >= Number(m[1])
    if ((m = /^\[\[?complete:([^\]]+)\]?\]$/.exec(a))) return badgeComplete(m[1]!)
    if (badgeId && /^[A-Za-z]?\d+[a-z]?$/.test(a)) return requirementDone(`${badgeId}.${a}`)
    return false
  }

  /** Signed off, or met by its own rule (its parts, a tally, other badges). */
  function requirementDone(id: string): boolean {
    if (reqMemo.has(id)) return reqMemo.get(id)!
    if (marks.get(id)?.state === 'done') return reqMemo.set(id, true), true
    const r = cat.requirements.get(id)
    if (!r || busy.has(id)) return false
    busy.add(id)
    const rules = [r.sub_logic, r.auto_logic].filter(Boolean).map(rule).filter((x): x is Rule => !!x)
    const done = rules.some((x) => evaluate(x, (a) => atom(a, r.badge_id)))
    busy.delete(id)
    reqMemo.set(id, done)
    return done
  }

  /** Awarded, or every requirement its rule asks for is done. */
  function badgeComplete(id: string): boolean {
    if (badgeMemo.has(id)) return badgeMemo.get(id)!
    if (awards.has(id)) return badgeMemo.set(id, true), true
    const b = cat.badges.get(id)
    const r = b?.logic ? rule(b.logic) : null
    if (!r || busy.has(id)) return false
    busy.add(id)
    const done = evaluate(r, (a) => atom(a, id))
    busy.delete(id)
    badgeMemo.set(id, done)
    return done
  }

  function stagesComplete() {
    stages ??= [...cat.badges.values()].filter((b) => b.oas_skill && badgeComplete(b.id)).length
    return stages
  }

  /** "x of y": the codes the badge's rule names, and how many are done. */
  function count(badgeId: string) {
    const b = cat.badges.get(badgeId)
    const list = codes(b?.logic ? rule(b.logic) : null)
    return { done: list.filter((c) => requirementDone(`${badgeId}.${c}`)).length, total: list.length }
  }

  return { marks, awards, tallies, tally, requirementDone, badgeComplete, stagesComplete, count }
}
