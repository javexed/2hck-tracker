// A whole ScoutsTracker copy in one go: the folder written by tools/scoutstracker-export, with a
// folder for each section in it (beavers, cubs, scouts, venturers, rovers, group). For each section
// found: the badge catalogue, the roster, progress and events; then the events' files; then
// qualifications. Matched on ScoutsTracker's ids, so running it again with a newer copy updates
// rather than duplicates. Prints counts only: never names or details.
//
//   DATABASE_URL=… DATA_KEY=… tsx src/import/all.ts <copy folder>
import { access } from 'node:fs/promises'
import { connect } from '../db.js'
import { migrate } from '../migrate.js'
import { sealer } from '../crypto.js'
import { importCopy, SECTION_KEYS, type SectionKey } from './scoutstracker.js'
import { importFiles } from './files.js'
import { importQualifications } from './qualifications.js'

const has = (path: string) => access(path).then(() => true, () => false)
const print = (title: string, report: Record<string, number>) => {
  console.log(`\n${title}`)
  for (const [k, n] of Object.entries(report).sort()) console.log(`${String(n).padStart(7)}  ${k}`)
}

const stop = (why: string): never => { console.error(why); process.exit(1) }
const root = process.argv[2] ?? stop('usage: import/all <copy folder>')
const found: SectionKey[] = []
for (const key of SECTION_KEYS) if (await has(`${root}/${key}/tables.json`)) found.push(key)
if (!found.length) stop(`No section folders with a tables.json in ${root}: expected ${SECTION_KEYS.join(', ')}.`)
const key = process.env.DATA_KEY ?? stop('DATA_KEY is not set: private details could not be sealed.')

const db = connect(process.env.DATABASE_URL ?? '')
await migrate(db)
const seal = sealer(key)
console.log(`Sections in this copy: ${found.join(', ')}`)
// Every roster first: a file or a qualification may belong to an event or a member of another section.
for (const key of found) print(`${key}: roster, badges, progress, events`, await importCopy(db, seal, `${root}/${key}`, key))
for (const key of found) {
  if (await has(`${root}/${key}/files/index.json`)) print(`${key}: files`, await importFiles(db, `${root}/${key}`))
  print(`${key}: qualifications`, await importQualifications(db, `${root}/${key}`))
}
await db.destroy()
console.log('\nDone.')
