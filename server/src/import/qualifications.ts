// Qualification types and each member's qualifications from a ScoutsTracker copy
// (tables.json). As ScoutsTracker itself does, records of a type since deleted are
// left out, and the first of a repeated type is kept. Running it again updates.
// Prints counts only.
//
//   DATABASE_URL=… tsx src/import/qualifications.ts <copy folder>
import { readFile } from 'node:fs/promises'
import type { Kysely } from 'kysely'
import { connect, type Database } from '../db.js'
import { migrate } from '../migrate.js'

interface StType { qualificationid: number | string; name?: string; label?: string; category?: string; term?: number }
interface StHeld { qualificationid: number | string; expiry?: number }
// Screening every Scouter needs, by ScoutsTracker's short name. Changed afterwards on the Qualifications page.
const REQUIRED = new Set(['PRC', 'RIS', 'VS', 'CYS'])
const dayOf = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))

export async function importQualifications(db: Kysely<Database>, folder: string) {
  const tables = JSON.parse(await readFile(`${folder}/tables.json`, 'utf8')) as { Qualifications?: Record<string, StType>; Members?: Record<string, { memberid: number; quals?: StHeld[] }> }
  const count: Record<string, number> = {}
  const add = (k: string) => (count[k] = (count[k] ?? 0) + 1)
  const ids = new Map<string, { id: number; term: number }>()
  for (const t of Object.values(tables.Qualifications ?? {})) {
    const short = (t.label ?? '').trim().slice(0, 12)
    const values = { name: (t.name ?? '').replace(/\s+/g, ' ').trim() || '(no name)', short, category: (t.category ?? '').trim(), term_years: Math.min(20, Math.max(0, t.term ?? 0)) }
    const row = await db.insertInto('qualification').values({ st_id: String(t.qualificationid), ...values, required: REQUIRED.has(short) })
      .onConflict((oc) => oc.column('st_id').doUpdateSet(values)).returning('id').executeTakeFirstOrThrow()
    ids.set(String(t.qualificationid), { id: row.id, term: values.term_years })
    add('qualification types')
  }
  for (const m of Object.values(tables.Members ?? {})) {
    if (!m.quals?.length) continue
    const member = await db.selectFrom('member_section').select('member_id as id').where('st_id', '=', String(m.memberid)).executeTakeFirst()
    if (!member) { add('skipped: member not found'); continue }
    const seen = new Set<string>()
    for (const q of m.quals) {
      const type = ids.get(String(q.qualificationid))
      if (!type) { add('skipped: its type was deleted in ScoutsTracker'); continue }
      if (seen.has(String(q.qualificationid))) { add('skipped: repeated'); continue }
      seen.add(String(q.qualificationid))
      const set = { expires_on: type.term > 0 && q.expiry && q.expiry > 0 ? dayOf(q.expiry) : null }
      // A date MyScouts gave (import/myscouts.ts) stays: the register decides training.
      const done = await db.insertInto('member_qualification').values({ member_id: member.id, qualification_id: type.id, ...set, updated_by: 'ScoutsTracker', source: 'scoutstracker' })
        .onConflict((oc) => oc.columns(['member_id', 'qualification_id']).doUpdateSet(set).where('member_qualification.source', '<>', 'myscouts')).returning('member_id').executeTakeFirst()
      add(done ? 'qualifications recorded' : 'qualifications kept from MyScouts')
    }
  }
  return count
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const folder = process.argv[2]
  if (!folder) throw new Error('usage: qualifications.ts <copy folder>')
  const db = connect(process.env.DATABASE_URL ?? '')
  await migrate(db)
  for (const [k, n] of Object.entries(await importQualifications(db, folder)).sort()) console.log(`${String(n).padStart(5)}  ${k}`)
  await db.destroy()
}
