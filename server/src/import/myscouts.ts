// Brings a copy of MyScouts reports (CSV files, as MyScouts hands them out) into the tracker.
// MyScouts is Scouts Canada's register, so it decides a member's number, registration and training;
// names, contact details and everything else stay as the tracker has them. Nobody is added or removed:
// people in one system and not the other are listed for a person to sort out.
// Running it again updates. Returns counts and lists of names; it prints nothing.
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import type { Kysely } from 'kysely'
import type { Database } from '../db.js'

/** A CSV file as rows of named fields. Quoted fields may hold commas, quotes and line breaks. */
export function parseCsv(text: string): { columns: string[]; rows: Record<string, string>[] } {
  const lines: string[][] = []
  let field = '', line: string[] = [], quoted = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++ } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { line.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      line.push(field); field = ''
      if (line.some((f) => f !== '')) lines.push(line)
      line = []
    } else field += c
  }
  line.push(field)
  if (line.some((f) => f !== '')) lines.push(line)
  const columns = (lines.shift() ?? []).map((c) => c.trim())
  return { columns, rows: lines.map((l) => Object.fromEntries(columns.map((c, i) => [c, (l[i] ?? '').trim()]))) }
}

export interface MyScoutsReport { counts: Record<string, number>; lists: { what: string; names: string[] }[] }

const UNIT: [RegExp, number][] = [[/colony/i, 1], [/pack/i, 2], [/troop/i, 3], [/company/i, 4], [/crew/i, 5]]
/** MyScouts course codes that are the same thing as a qualification the tracker already has, by its short name. */
const COURSES: Record<string, string> = {
  RIS: 'RIS', 'ELTMS1/A-CYS': 'CYS', 'ELT-VS': 'VS', SSP: 'SSP', 'TOE/CPR-AED': 'CPRC', 'TOE/SFA': 'SFA',
  'TOE/WFA': 'WFA', 'TMS1/CP': 'WBICP', 'TMS2/CP': 'WBIICP', 'TMS1/B': 'WBICOL', 'TMS2/B': 'WBIIC', 'TMS3/B': 'WBIIICOL',
  'TMS1/C': 'WBIP', 'TMS2/C': 'WBIIP', 'TMS3/C': 'WBIIIP', 'TMS1/S': 'WBIT', 'TMS2/S': 'WBIIT', 'TMS3/S': 'WBIIIT', 'TMS1/GC': 'WBIGCO', 'TMS1/ST': 'WBIST',
}
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** MyScouts writes dates as 11/02/2028 (month first). A date that cannot be one, or is absurdly far off, is none. */
function day(text: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim())
  if (!m) return null
  const [, mo, d, y] = m
  if (+mo! < 1 || +mo! > 12 || +d! < 1 || +d! > 31 || +y! < 1950 || +y! > new Date().getFullYear() + 25) return null
  return `${y}-${mo!.padStart(2, '0')}-${d!.padStart(2, '0')}`
}

/** What MyScouts says that an answer was given to: when this is different the next time, the question is asked again. */
const SAID = [['status', 'registration'], ['role', 'role']] as const
export function whatChanged(then: Record<string, unknown> | null, now: Record<string, unknown>): string {
  if (!then) return ''
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  return SAID.filter(([k]) => text(then[k]).toLowerCase() !== text(now[k]).toLowerCase())
    .map(([k, word]) => `${word} was ${text(then[k]) ? `"${text(then[k])}"` : 'not given'}, now ${text(now[k]) ? `"${text(now[k])}"` : 'not given'}`).join('; ')
}

export async function importMyScouts(db: Kysely<Database>, folder: string, today = new Date().toISOString().slice(0, 10)): Promise<MyScoutsReport> {
  const counts: Record<string, number> = {}
  const add = (k: string) => (counts[k] = (counts[k] ?? 0) + 1)
  const lists = new Map<string, Set<string>>()
  // Differences a person has to settle: kept for the IT page, where each gets an answer.
  const decide: { kind: 'tracker_only' | 'myscouts_only' | 'not_active' | 'status'; key: string; member_id: number | null; section_id: number | null; name: string; detail: Record<string, unknown> }[] = []
  const note = (what: string, name: string) => { if (!lists.has(what)) lists.set(what, new Set()); lists.get(what)!.add(name) }
  const read = async (name: string) => (existsSync(`${folder}/${name}.csv`) ? parseCsv(await readFile(`${folder}/${name}.csv`, 'utf8')).rows : null)

  const members = await db.selectFrom('member').select(['id', 'first_name', 'last_name', 'kind', 'status', 'membership_number', 'registration_status', 'registration_year', 'renewed_next_year']).execute()
  // Numbers are compared as numbers: spaces and leading zeros do not make two of one.
  const plain = (n: string) => n.replace(/\s+/g, '').replace(/^0+(?=\d)/, '')
  const byNumber = new Map(members.filter((m) => m.membership_number).map((m) => [plain(m.membership_number!), m]))
  const matched = new Set<number>()
  /** By number; failing that, by name, when exactly one member of that kind has it and no other row has claimed them. */
  const find = (number: string, first: string, last: string, youth: boolean | null) => {
    const known = number ? byNumber.get(plain(number)) : undefined
    if (known) return { member: known, byName: false }
    const named = members.filter((m) => same(m.first_name, first) && same(m.last_name, last) && !matched.has(m.id) && (youth === null || (m.kind === 'youth') === youth))
    return named.length === 1 ? { member: named[0]!, byName: true } : null
  }

  const listing = await read('MembershipListing')
  const covered = new Set<number>()
  if (listing) {
    // Someone registered in two places appears twice: the row for their main one is the one to go by.
    const rows = new Map<string, Record<string, string>>()
    for (const r of listing) {
      const key = r.Member_Number || `${r.First_Name} ${r.Last_name}`
      if (!rows.has(key) || /^y/i.test(r.Primary_Org_Flag ?? '')) rows.set(key, r)
    }
    for (const r of listing) for (const [re, id] of UNIT) if (re.test(r.Organization ?? '')) covered.add(id)
    for (const r of rows.values()) {
      const name = `${r.First_Name ?? ''} ${r.Last_name ?? ''}`.trim()
      const hit = find(r.Member_Number ?? '', r.First_Name ?? '', r.Last_name ?? '', /participant/i.test(r.Member_Type ?? '') ? true : /volunteer/i.test(r.Member_Type ?? '') ? false : null)
      if (!hit) {
        note('In MyScouts, not found in the tracker', `${name} (${r.Scouting_Role || r.Member_Type || 'member'})`); add('in MyScouts, not found in the tracker')
        decide.push({ kind: 'myscouts_only', key: `myscouts_only:${r.Member_Number || name.toLowerCase()}`, member_id: null, section_id: UNIT.find(([re]) => re.test(r.Organization ?? ''))?.[1] ?? null, name,
          detail: { firstName: r.First_Name ?? '', lastName: r.Last_name ?? '', number: r.Member_Number ?? '', youth: !/volunteer/i.test(r.Member_Type ?? ''), role: r.Scouting_Role ?? '', status: r.Member_Status ?? '', year: r.ScoutingYear ?? '' } })
        continue
      }
      const m = hit.member
      matched.add(m.id)
      const set = {
        membership_number: r.Member_Number || m.membership_number,
        registration_status: r.Member_Status || null,
        registration_year: r.ScoutingYear || null,
        renewed_next_year: /^y/i.test(r.RenewedNextYear ?? '') ? true : /^n/i.test(r.RenewedNextYear ?? '') ? false : null,
      }
      if (hit.byName && set.membership_number) { add(m.membership_number ? 'membership numbers corrected (matched by name)' : 'membership numbers filled in (matched by name)'); byNumber.set(plain(set.membership_number), m) }
      const changed = hit.byName || set.registration_status !== m.registration_status || set.registration_year !== m.registration_year || set.renewed_next_year !== m.renewed_next_year
      add(changed ? 'registration updated' : 'registration unchanged')
      await db.updateTable('member').set({ ...set, registration_seen_on: today, updated_at: new Date() }).where('id', '=', m.id).execute()
      Object.assign(m, set)
      const unit = UNIT.find(([re]) => re.test(r.Organization ?? ''))?.[1]
      if (unit && !(await db.selectFrom('member_section').select('id').where('member_id', '=', m.id).where('section_id', '=', unit).where('status', '=', 'active').executeTakeFirst())) {
        note('On the MyScouts list, not active in that section in the tracker', name); add('on the MyScouts list, not active in that section in the tracker')
        decide.push({ kind: 'not_active', key: `not_active:${m.id}:${unit}`, member_id: m.id, section_id: unit, name, detail: { role: r.Scouting_Role ?? '', status: r.Member_Status ?? '' } })
      }
      if (set.registration_status && !/^active$/i.test(set.registration_status)) {
        note(`Registration is "${set.registration_status}" in MyScouts`, name)
        // Active here all the same: MyScouts may be behind, or wrong. Asked once, and again only when it says something else.
        if (m.status === 'active') decide.push({ kind: 'status', key: `status:${m.id}`, member_id: m.id, section_id: unit ?? null, name, detail: { status: set.registration_status, role: r.Scouting_Role ?? '' } })
      }
      if (r.Email_Address) {
        // Only where the tracker has an address to differ from: many members have none recorded here.
        const has = (await db.selectFrom('member_email').select('email').where('member_id', '=', m.id).execute()).map((e) => e.email)
        if (has.length && !has.includes(r.Email_Address.toLowerCase())) { note('Email in MyScouts is not one the tracker has (left as it is)', name); add('email differs (left as it is)') }
      }
    }
    // Active in the tracker, in a section this copy covers, and not on MyScouts' list.
    if (covered.size) {
      const active = await db.selectFrom('member_section').innerJoin('member', 'member.id', 'member_section.member_id')
        .select(['member.id', 'member.first_name', 'member.last_name', 'member_section.section_id']).where('member_section.status', '=', 'active').where('member_section.section_id', 'in', [...covered])
        .where('member.kind', 'in', ['youth', 'leader']).execute()
      for (const a of active) {
        if (matched.has(a.id)) continue
        const name = `${a.first_name} ${a.last_name}`.trim()
        note('Active in the tracker, not on the MyScouts list', name); add('active in the tracker, not on the MyScouts list')
        decide.push({ kind: 'tracker_only', key: `tracker_only:${a.id}:${a.section_id}`, member_id: a.id, section_id: a.section_id, name, detail: {} })
      }
    }
  }

  const training = await read('TrainingReport')
  if (training) {
    const types = await db.selectFrom('qualification').select(['id', 'short', 'name', 'term_years', 'st_id']).where('retired', '=', false).orderBy('id').execute()
    // The newest completed record of each course, for each person.
    const latest = new Map<string, { row: Record<string, string>; done: string | null; expires: string | null }>()
    for (const r of training) {
      if (r.z03_completed_flag !== '1' && !r.z03_results) { add('training skipped: not completed'); continue }
      const key = `${r.cst_recno}|${r.z01_course_code}`
      const rec = { row: r, done: day(r.z03_completion_date ?? ''), expires: day(r.z03_expiration_date ?? '') }
      const had = latest.get(key)
      if (!had || (rec.done ?? '') > (had.done ?? '')) latest.set(key, rec)
    }
    const dated = new Set([...latest.values()].filter((v) => v.expires).map((v) => v.row.z01_course_code))
    for (const { row: r, done, expires } of latest.values()) {
      const code = r.z01_course_code ?? ''
      const name = `${r.ind_first_name ?? ''} ${r.ind_last_name ?? ''}`.trim()
      const course = (r.z01_course_name ?? code).replace(/^\*/, '').replace(/\s+/g, ' ').trim()
      const hit = find(r.cst_recno ?? '', r.ind_first_name ?? '', r.ind_last_name ?? '', false)
      if (!hit) { note('Training for someone not found in the tracker', name); add('training skipped: person not found'); continue }
      const short = COURSES[code]
      let held: { qualification_id: number; expires_on: string | null }[] = []
      let type = undefined as (typeof types)[number] | undefined
      if (short) {
        const fits = types.filter((t) => t.short === short)
        held = fits.length ? await db.selectFrom('member_qualification').select(['qualification_id', 'expires_on']).where('member_id', '=', hit.member.id).where('qualification_id', 'in', fits.map((t) => t.id)).execute() : []
        // A group with several sections has the type once for each: the one this person already holds, else the first.
        type = fits.find((t) => held.some((h) => h.qualification_id === t.id)) ?? fits[0]
      }
      if (!type && dated.has(code)) {
        // Something that runs out and the tracker has no type for: it gets one, so its date is watched.
        type = types.find((t) => t.st_id === `myscouts:${code}`)
        if (!type) {
          const made = await db.insertInto('qualification').values({ st_id: `myscouts:${code}`, name: course.slice(0, 120), short: code.replace(/^.*\//, '').slice(0, 12), category: 'MyScouts' })
            .onConflict((oc) => oc.column('st_id').doUpdateSet({ retired: false })).returning(['id', 'short', 'name', 'term_years', 'st_id']).executeTakeFirstOrThrow()
          types.push(made); type = made; add('qualification types added')
        }
        held = await db.selectFrom('member_qualification').select(['qualification_id', 'expires_on']).where('member_id', '=', hit.member.id).where('qualification_id', '=', type.id).execute()
      }
      if (!type) { note('Courses not brought over (the tracker has no matching qualification)', `${course} [${code}]`); add('training not brought over: no matching qualification'); continue }
      // MyScouts' date; where it gives none and the qualification runs for a set time, that long from when it was done.
      let until = expires
      if (!until && type.term_years > 0 && done) until = `${+done.slice(0, 4) + type.term_years}${done.slice(4)}`
      const now = held.find((h) => h.qualification_id === type!.id)
      if (now && now.expires_on && (!until || until < now.expires_on) && type.term_years > 0) { add('qualifications kept: the tracker has a later date'); continue }
      if (now && (now.expires_on ?? null) === (until ?? null)) { add('qualifications unchanged'); continue }
      await db.insertInto('member_qualification').values({ member_id: hit.member.id, qualification_id: type.id, expires_on: until, updated_by: 'MyScouts', source: 'myscouts' })
        .onConflict((oc) => oc.columns(['member_id', 'qualification_id']).doUpdateSet({ expires_on: until, updated_by: 'MyScouts', updated_at: new Date() })).execute()
      add(now ? 'qualifications updated' : 'qualifications recorded')
    }
  }
  if (listing) {
    // What is no longer a difference goes, answered or not: should it come back one day, it is asked afresh.
    // (An answered one is only let go where this copy covers its section: a copy of one section says nothing of the others.)
    const keys = decide.map((d) => d.key)
    let gone = db.deleteFrom('myscouts_decision').where((eb) => eb.or([eb('decided', 'is', null), eb('section_id', 'is', null), ...(covered.size ? [eb('section_id', 'in', [...covered])] : [])]))
    if (keys.length) gone = gone.where('key', 'not in', keys)
    await gone.execute()
    const answered = new Map((keys.length ? await db.selectFrom('myscouts_decision').select(['key', 'decided', 'decided_by', 'answered_as']).where('key', 'in', keys).where('decided', 'is not', null).execute() : []).map((r) => [r.key, r]))
    for (const d of decide) {
      // Still the same difference, and MyScouts says what it said when this was answered: nothing to ask.
      // MyScouts says something else now: the answer was to something that is no longer so, and it is asked again.
      const was = answered.get(d.key)
      const changed = was ? whatChanged(was.answered_as, d.detail) : ''
      const again = changed ? { decided: null, decided_at: null, answered_as: null, changed: `Asked again: ${changed}${was?.decided_by ? ` (last answered by ${was.decided_by})` : ''}` } : {}
      if (changed) add('asked again: MyScouts says something else now')
      await db.insertInto('myscouts_decision').values({ ...d, detail: JSON.stringify(d.detail) })
        .onConflict((oc) => oc.column('key').doUpdateSet({ name: d.name, detail: JSON.stringify(d.detail), seen_at: new Date(), ...again })).execute()
    }
    const open = await db.selectFrom('myscouts_decision').select((eb) => eb.fn.countAll<string>().as('n')).where('decided', 'is', null).executeTakeFirstOrThrow()
    if (Number(open.n)) counts['to decide after loading'] = Number(open.n)
  }
  if (!listing && !training) throw new Error('this copy has neither the membership listing nor the training report')
  return { counts, lists: [...lists].map(([what, names]) => ({ what, names: [...names].sort((a, b) => a.localeCompare(b)) })).sort((a, b) => a.what.localeCompare(b.what)) }
}
