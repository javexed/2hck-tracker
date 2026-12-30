// Numbered SQL files in ../migrations, each run once, in order, in its own
// transaction; what has run is recorded in schema_migration.
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { sql, type Kysely } from 'kysely'
import type { Database } from './db.js'

const DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

export async function migrate(db: Kysely<Database>, dir = DIR): Promise<string[]> {
  await sql`create table if not exists schema_migration (name text primary key, at timestamptz not null default now())`.execute(db)
  const done = new Set((await sql<{ name: string }>`select name from schema_migration`.execute(db)).rows.map((r) => r.name))
  const files = (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort()
  const ran: string[] = []
  for (const file of files) {
    if (done.has(file)) continue
    const text = await readFile(dir + file, 'utf8')
    await db.transaction().execute(async (tx) => {
      await sql.raw(text).execute(tx)
      await sql`insert into schema_migration (name) values (${file})`.execute(tx)
    })
    ran.push(file)
  }
  return ran
}
