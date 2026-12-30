// Copies a group's own records out of ScoutsTracker from a terminal, for import/all.ts to load:
// the same copying the IT page's import does (copy.ts), for a server without the browser in it.
// Asks for the ScoutsTracker email address, password and security PIN, hidden as you type; they are
// typed into ScoutsTracker's own boxes and kept only in this program's memory.
//
//   tsx src/import/copy-cli.ts [--out=<folder>] [beavers cubs scouts venturers rovers group]
import { appendFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { scoutsTrackerCopier } from './copy.js'
import { SECTION_KEYS, type SectionKey } from './scoutstracker.js'

function ask(question: string, echo = false): Promise<string> {
  return new Promise((done) => {
    if (!process.stdin.isTTY) { console.error('This needs something typed. Run it in a terminal.'); process.exit(1) }
    process.stdout.write(question)
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8')
    let typed = ''
    const on = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', on); process.stdout.write('\n'); return done(typed) }
        if (c === '\u0003') { process.stdin.setRawMode(false); process.stdout.write('\n'); process.exit(130) }
        if (c === '\u007f' || c === '\b') typed = typed.slice(0, -1)
        else if (c >= ' ') { typed += c; if (echo) process.stdout.write(c) }
      }
    }
    process.stdin.on('data', on)
  })
}
async function askPin(question: string, optional = false): Promise<string> {
  for (;;) {
    const typed = (await ask(question)).trim()
    if ((!typed && optional) || /^\d{3,12}$/.test(typed)) return typed
    console.log('That does not look like a PIN (digits only). Try again.')
  }
}

const named = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const wanted = (named.length ? named : [...SECTION_KEYS]) as SectionKey[]
for (const w of wanted) if (!SECTION_KEYS.includes(w)) { console.error(`unknown section "${w}". Choose from: ${SECTION_KEYS.join(', ')}`); process.exit(1) }
const root = resolve(process.argv.find((a) => a.startsWith('--out='))?.slice(6) || 'scoutstracker-copy')

const email = (await ask('Your ScoutsTracker email address: ', true)).trim()
const password = await ask('Your ScoutsTracker password, not shown: ')
const terms = /^y(es)?$/i.test((await ask('ScoutsTracker may ask for its terms of service (scoutstracker.ca/legal/termsofservice.html) to be accepted.\nThey say not to use automated means, which this is. Do you accept them, and go ahead? yes/no: ', true)).trim())
if (!terms) { console.error('Stopped: nothing was copied.'); process.exit(1) }
let pin = await askPin('ScoutsTracker security PIN, not shown: ')
const copier = await scoutsTrackerCopier(root)
const summary: string[] = []
for (const section of wanted) {
  const go = () => copier.copy(section, { email, password, pin, terms }, `${root}/${section}`, (line) => process.stdout.write(`\r${section}: ${line.padEnd(70).slice(0, 70)}`))
  let out = await go()
  if (out.status === 'pin') {
    process.stdout.write('\n')
    const other = await askPin(`ScoutsTracker says "Incorrect PIN". A different PIN for the ${section} login (Enter alone = skip it), not shown: `, true)
    if (other) { const before = pin; pin = other; out = await go(); if (out.status === 'pin') pin = before }
  }
  const line = out.status === 'copied' ? out.line : out.status === 'pin' ? 'Incorrect PIN, says the site. Skipped.' : out.status === 'no-pin' ? 'this login has no security PIN set in ScoutsTracker, so it cannot be opened from here. Skipped.' : `not copied (${out.why})`
  process.stdout.write(`\r${section}: ${line}\n`)
  summary.push(`${section}: ${line}`)
  if (out.status === 'failed' && out.stop) break
}
await copier.close()
rmSync(`${root}/.browser`, { recursive: true, force: true })
appendFileSync(`${root}/summary.txt`, `--- run at ${new Date().toLocaleTimeString('en-CA')}\n${summary.join('\n')}\n`, { mode: 0o600 })
console.log(`\nDone. Everything is in ${root} and nothing was changed on ScoutsTracker.\nIt holds members' private details: keep it to yourself, and delete it once it is loaded.`)
process.exit(0)
