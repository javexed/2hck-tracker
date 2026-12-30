// Attaches the files of a ScoutsTracker copy to their events (files/index.json,
// written by the scraper). Files that went with an activity application, or that
// ScoutsTracker did not show to everyone, are kept for leaders. Running it again adds nothing twice.
//
//   DATABASE_URL=… tsx src/import/files.ts <copy folder>
import { readFile } from 'node:fs/promises'
import type { Kysely } from 'kysely'
import { connect, type Database } from '../db.js'
import { migrate } from '../migrate.js'
import { attach, fileType } from '../routes/files.js'

interface Entry { from: string; outingid?: number | null; file: string | null; att: { name?: string; visibility?: number; isapplicationform?: boolean } }

export async function importFiles(db: Kysely<Database>, folder: string) {
  const index = JSON.parse(await readFile(`${folder}/files/index.json`, 'utf8')) as Entry[]
  const count: Record<string, number> = {}
  const add = (k: string) => (count[k] = (count[k] ?? 0) + 1)
  for (const e of index) {
    if (e.from !== 'event') { add('skipped: from an email'); continue }
    if (!e.file) { add('skipped: no file in the copy'); continue }
    const event = (await db.selectFrom('event').select('id').where('st_id', '=', String(e.outingid)).executeTakeFirst())
      ?? (await db.selectFrom('event_st_alias').select('event_id as id').where('st_id', '=', String(e.outingid)).executeTakeFirst())
    if (!event) { add('skipped: event not found'); continue }
    const data = await readFile(`${folder}/files/${e.file}`)
    const name = (e.att.name || e.file.replace(/^[0-9a-f]{32}-/, '')).trim()
    const type = fileType(data, name) ?? fileType(data, e.file)
    if (!type) { add('skipped: not a kind we keep'); continue }
    const audience = e.att.isapplicationform || e.att.visibility === 2 ? 'leaders' as const : 'everyone' as const
    const { added } = await attach(db, event.id, data, type, { name, audience, added_by: 'ScoutsTracker', source: 'scoutstracker' })
    add(added ? `attached, for ${audience}` : 'already there')
  }
  return count
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const folder = process.argv[2]
  if (!folder) throw new Error('usage: files.ts <copy folder>')
  const db = connect(process.env.DATABASE_URL ?? '')
  await migrate(db)
  for (const [k, n] of Object.entries(await importFiles(db, folder)).sort()) console.log(`${String(n).padStart(5)}  ${k}`)
  await db.destroy()
}
