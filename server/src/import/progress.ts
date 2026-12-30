// Badge progress from a ScoutsTracker copy (globals.json): requirements signed
// off or ready for review, badges awarded, tallies. Keyed in ScoutsTracker by
// personid, which follows a child from Cubs to Scouts, so earlier sections'
// OAS stages come along. Replaces earlier imported rows for these members;
// what leaders recorded here (source 'tracker') always stays.
import type { Transaction } from 'kysely'
import type { Database } from '../db.js'

type Entry = { when?: number; by?: number; notes?: string; outingid?: number }
type ByPerson<T> = Record<string, Record<string, T>>

const at = (ms: unknown) => new Date(typeof ms === 'number' && ms > 0 ? ms : 0)
const outing = (id: unknown) => (typeof id === 'number' && id > 0 ? String(id) : null)

export async function importProgress(tx: Transaction<Database>, globals: Record<string, unknown>, memberByPerson: Map<string, number>) {
  const report: Record<string, number> = {}
  const count = (k: string, n = 1) => (report[k] = (report[k] ?? 0) + n)
  const names = (globals.g_mapLoginNames ?? {}) as Record<string, string>
  const who = (by: unknown) => (by != null && names[String(by)]?.trim()) || ''

  const requirements = new Set((await tx.selectFrom('requirement').select('id').execute()).map((r) => r.id))
  const badges = new Set((await tx.selectFrom('badge').select('id').execute()).map((b) => b.id))
  // Each section's copy holds what ScoutsTracker loaded for its own people, and a person can be in two copies
  // with more in one than the other. So a copy replaces only what it names (this person's this requirement,
  // this badge), and never takes away what another copy brought.
  // Handing out is recorded here, not in ScoutsTracker: an award keeps it, and an award new to the
  // tracker from before this Scouting year is taken as handed out, as at the first move.
  const now = new Date(), yearStart = new Date(`${now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1}-09-01T00:00:00-04:00`)

  const member = (personId: string) => {
    const id = memberByPerson.get(personId)
    if (!id) count('progress of people not on the roster (skipped)')
    return id
  }

  // Done before ready: a requirement both done and marked ready is done.
  for (const [table, state] of [['g_setMarkedRequirements_person', 'done'], ['g_setReadyRequirements_person', 'ready']] as const) {
    for (const [personId, items] of Object.entries((globals[table] ?? {}) as ByPerson<Entry>)) {
      const memberId = member(personId)
      if (!memberId) continue
      const rows = Object.entries(items ?? {}).filter(([rid]) => requirements.has(rid) || (count(`requirements ${state}: not in the catalogue (skipped)`), false))
      for (let i = 0; i < rows.length; i += 500) {
        await tx.deleteFrom('requirement_mark').where('source', '=', 'scoutstracker').where('member_id', '=', memberId).$if(state === 'ready', (q) => q.where('state', '=', 'ready')).where('requirement_id', 'in', rows.slice(i, i + 500).map(([rid]) => rid)).execute()
        const values = rows.slice(i, i + 500).map(([rid, e]) => ({
          member_id: memberId, requirement_id: rid, state, at: at(e.when), recorded_by: who(e.by), notes: e.notes ?? '', st_outing_id: outing(e.outingid), source: 'scoutstracker' as const,
        }))
        const done = await tx.insertInto('requirement_mark').values(values).onConflict((oc) => oc.doNothing()).returning('requirement_id').execute()
        count(`requirements ${state}`, done.length)
      }
    }
  }

  for (const [personId, items] of Object.entries((globals.g_setAwardedBadges_person ?? {}) as ByPerson<Entry>)) {
    const memberId = member(personId)
    if (!memberId) continue
    for (const [bid, e] of Object.entries(items ?? {})) {
      if (!badges.has(bid)) { count('badges awarded: not in the catalogue (skipped)'); continue }
      const when = at(e.when)
      const given = when < yearStart ? { presented_on: when.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }), presented_by: 'assumed at the move from ScoutsTracker' } : {}
      await tx.insertInto('badge_award').values({ member_id: memberId, badge_id: bid, at: when, recorded_by: who(e.by), notes: e.notes ?? '', source: 'scoutstracker', ...given })
        .onConflict((oc) => oc.columns(['member_id', 'badge_id']).doUpdateSet({ at: when, recorded_by: who(e.by), notes: e.notes ?? '' }).where('badge_award.source', '=', 'scoutstracker')).execute()
      count('badges awarded')
    }
  }

  for (const [personId, items] of Object.entries((globals.g_setTallies_person ?? {}) as ByPerson<{ list?: (Entry & { count?: number; type?: number })[] }>)) {
    const memberId = member(personId)
    if (!memberId) continue
    for (const [rid, t] of Object.entries(items ?? {})) {
      if (!requirements.has(rid)) { count('tally entries: not in the catalogue (skipped)', t.list?.length ?? 0); continue }
      const values = (t.list ?? []).map((e) => ({
        member_id: memberId, requirement_id: rid, kind: e.type === 0 ? ('set' as const) : ('add' as const), amount: Number(e.count ?? 0),
        at: at(e.when), recorded_by: who(e.by), notes: e.notes ?? '', st_outing_id: outing(e.outingid), source: 'scoutstracker' as const,
      }))
      await tx.deleteFrom('tally_entry').where('source', '=', 'scoutstracker').where('member_id', '=', memberId).where('requirement_id', '=', rid).execute()
      if (values.length) await tx.insertInto('tally_entry').values(values).execute()
      count('tally entries', values.length)
    }
  }
  return report
}
