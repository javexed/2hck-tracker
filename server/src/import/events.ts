// Events from a ScoutsTracker copy (globals.json g_mapOutings), with sign-ups
// and attendance for members on the roster. Upserts on ScoutsTracker's event
// id; sign-ups and attendance from an earlier import are replaced, what was
// recorded here stays.
//
// Sign-up codes, read from how often each ended in the youth being there:
//   0 going (80% came), 3 confirmed (95%), 5 maybe (31%), 1 not going (3%),
//   6 not going (none came). 4 is "invited, no answer yet": it covers nearly
//   the whole roster at many events, all of it at one still to come, so it
//   is not an answer and is not stored. The code itself is kept in st_status.
import { sql, type Transaction } from 'kysely'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'

const ANSWERS: Record<number, 'yes' | 'no' | 'maybe'> = { 0: 'yes', 3: 'yes', 5: 'maybe', 1: 'no', 6: 'no' }
const INVITED = 4

interface StOuting {
  outingid: number; displayname?: string; date: number; timestampend?: number; isallday?: boolean; location?: string; status?: number
  visibility?: number; closed?: boolean; labels?: { name?: string; namesingular?: string }[]; cost?: { participant?: number; leader?: number; other?: number; overrides?: { memberid: number; cost: number }[] }
  notes2?: { notes?: string; visibility?: number }[]; relatedreqs?: string[]
  ismultiaccount?: boolean; subscription?: { outingkey?: string } | null
  signups?: { memberid: number; status: number; when?: number; guests?: number | unknown[] }[]; attendees?: { memberid: number }[]
}

// Payments: ScoutsTracker keeps a ledger per member and per event; a family's
// payment is a "deposit" row (type 3) on the event, plus two bookkeeping
// rows moving it between ledgers (type 0), which are not needed here.
// Negative deposits are refunds. Method codes from its LIST_PAYMENT_METHODS.
const DEPOSIT = 3
/** ScoutsTracker keeps a place as "room or address~%~name": here it reads "name (room or address)". */
export function placeOf(location: string): string {
  if (!location.includes('~%~')) return location.trim()
  const [detail = '', name = ''] = location.split('~%~').map((x) => x.trim().replace(/^[;, ]+|[;, ]+$/g, ''))
  return !detail ? name : !name ? detail : `${name} (${detail})`
}

const METHODS: Record<string, 'etransfer' | 'cash' | 'cheque' | 'card' | 'other'> = { '1': 'cash', '2': 'cheque', '3': 'etransfer', '4': 'card', '5': 'card', '0': 'other' }
interface StLedgerRow { transactionid: number; type: number; outingid: number; memberid: number; amount: number; when: number; category?: string; notes?: string }

const cents = (dollars: unknown) => (typeof dollars === 'number' && dollars > 0 ? Math.round(dollars * 100) : 0)

/** An event's id in the section that runs it, from a shared event's key ("0-1000000-<id>-<check>"); null when it is this copy's own. */
export function originOf(o: { outingid: number; ismultiaccount?: boolean; subscription?: { outingkey?: string } | null }): string | null {
  const id = o.ismultiaccount ? /^\d+-\d+-(\d+)-/.exec(o.subscription?.outingkey ?? '')?.[1] : undefined
  return id && id !== String(o.outingid) ? id : null
}

/**
 * Makes two records of the same event one: everything recorded against "from" moves to "into" (where "into" already
 * has its own answer, form or plan for the same member, that one stays), and "from" goes.
 */
export async function mergeEvents(tx: Transaction<Database>, from: number, into: number) {
  // One row per member (or file) per event.
  for (const [table, other] of [['event_signup', 'member_id'], ['event_attendance', 'member_id'], ['event_cost_override', 'member_id'], ['event_review', 'member_id'], ['consent_form', 'member_id'], ['event_file', 'file_id']] as const) {
    await sql`update ${sql.table(table)} t set event_id = ${into} where event_id = ${from} and not exists (select 1 from ${sql.table(table)} x where x.event_id = ${into} and x.${sql.ref(other)} = t.${sql.ref(other)})`.execute(tx)
    await sql`delete from ${sql.table(table)} where event_id = ${from}`.execute(tx)
  }
  // One per event.
  for (const table of ['activity_form', 'camp_plan'] as const) {
    await sql`update ${sql.table(table)} set event_id = ${into} where event_id = ${from} and not exists (select 1 from ${sql.table(table)} x where x.event_id = ${into})`.execute(tx)
    await sql`delete from ${sql.table(table)} where event_id = ${from}`.execute(tx)
  }
  for (const table of ['camp_block', 'event_proposal', 'incident', 'payment', 'requirement_mark', 'sms_ask', 'tally_entry', 'event_st_alias'] as const)
    await sql`update ${sql.table(table)} set event_id = ${into} where event_id = ${from}`.execute(tx)
  await sql`update message set invite_event_id = ${into} where invite_event_id = ${from}`.execute(tx)
  const old = await tx.deleteFrom('event').where('id', '=', from).returning(['st_id', 'sections']).executeTakeFirst()
  if (old?.st_id) await tx.insertInto('event_st_alias').values({ st_id: old.st_id, event_id: into }).onConflict((oc) => oc.column('st_id').doUpdateSet({ event_id: into })).execute()
  if (old) await sql`update event set sections = array(select distinct unnest(sections || ${sql.val(old.sections)}::integer[]) order by 1) where id = ${into}`.execute(tx)
}

/** Every imported event by any ScoutsTracker id it goes by. */
async function eventsBySt(tx: Transaction<Database>) {
  const map = new Map((await tx.selectFrom('event').select(['id', 'st_id']).where('st_id', 'is not', null).execute()).map((e) => [e.st_id!, e.id]))
  for (const a of await tx.selectFrom('event_st_alias').selectAll().execute()) map.set(a.st_id, a.event_id)
  return map
}

export async function importEvents(tx: Transaction<Database>, globals: Record<string, unknown>, memberIds: Map<number, number>, seal?: Sealer, sectionId = 3) {
  const cleared = new Set<number>()
  const report: Record<string, number> = {}
  const count = (k: string, n = 1) => (report[k] = (report[k] ?? 0) + n)
  const requirements = new Set((await tx.selectFrom('requirement').select('id').execute()).map((r) => r.id))

  for (const o of Object.values((globals.g_mapOutings ?? {}) as Record<string, StOuting>)) {
    if (!o?.outingid || typeof o.date !== 'number') continue
    const label = o.labels?.[0]
    const notes = o.notes2 ?? []
    // An event another section runs: it is one event here, on both calendars. The section that runs it sets its details.
    const origin = originOf(o)
    const values = {
      st_id: origin ?? String(o.outingid),
      title: (o.displayname ?? '').trim() || 'Event',
      kind: (label?.namesingular || label?.name || '').trim(),
      starts_at: new Date(o.date),
      ends_at: typeof o.timestampend === 'number' && o.timestampend > o.date ? new Date(o.timestampend) : null,
      all_day: !!o.isallday,
      location: placeOf(o.location ?? ''),
      status: o.status === 2 ? ('cancelled' as const) : o.status === 1 || o.status === undefined ? ('scheduled' as const) : ('tentative' as const),
      description: notes.filter((n) => n.visibility !== 2).map((n) => (n.notes ?? '').trim()).filter(Boolean).join('\n\n'),
      leader_notes: notes.filter((n) => n.visibility === 2).map((n) => (n.notes ?? '').trim()).filter(Boolean).join('\n\n'),
      cost_youth_cents: cents(o.cost?.participant),
      cost_leader_cents: cents(o.cost?.leader),
      cost_guest_cents: cents(o.cost?.other),
      signups_open: o.closed === false,
      requirement_ids: (o.relatedreqs ?? []).filter((r) => requirements.has(r)),
      st_visibility: o.visibility ?? null,
    }
    // What ScoutsTracker kept from families (its visibility 2) starts out for leaders only. Set when the event is first
    // brought over, not on a later run: someone may have opened it to families here since.
    const leaders_only = o.visibility === 2
    const { st_id: _st, ...update } = values
    let id: number
    if (origin) {
      const there = await tx.selectFrom('event').select('id').where('st_id', '=', origin).executeTakeFirst()
      // Brought in before sections were known, it was filed under this copy's own id: it becomes the shared event.
      const before = await tx.selectFrom('event').select('id').where('st_id', '=', String(o.outingid)).executeTakeFirst()
      if (before && !there) await tx.updateTable('event').set({ st_id: origin, section_id: null }).where('id', '=', before.id).execute()
      if (before && there && before.id !== there.id) { await mergeEvents(tx, before.id, there.id); count('shared events that were here twice, made one') }
      id = there?.id ?? before?.id ?? (await tx.insertInto('event').values({ ...values, section_id: null, sections: [sectionId] }).returning('id').executeTakeFirstOrThrow()).id
      await tx.insertInto('event_st_alias').values({ st_id: String(o.outingid), event_id: id }).onConflict((oc) => oc.column('st_id').doUpdateSet({ event_id: id })).execute()
      count('events shared with another section')
    } else {
      id = (await tx.insertInto('event').values({ ...values, section_id: sectionId, sections: [sectionId] })
        .onConflict((oc) => oc.column('st_id').doUpdateSet({ ...update, section_id: sectionId, updated_at: new Date() })).returning('id').executeTakeFirstOrThrow()).id
      count('events')
    }
    await sql`update event set sections = array(select distinct unnest(sections || ${sectionId}::integer) order by 1) where id = ${id} and not sections @> array[${sectionId}::integer]`.execute(tx)

    // What came from this section's copy is replaced. A shared event is in each section's copy, and a person can
    // be in two: what another section's copy brought stays, and wins where both have an answer.
    // The section that runs a shared event has it twice in its own copy (its own record, and the one it shares): cleared once.
    const first = !cleared.has(id)
    cleared.add(id)
    if (first) {
      await tx.deleteFrom('event_signup').where('event_id', '=', id).where('source', '=', 'scoutstracker').where('st_section', '=', sectionId).execute()
      await tx.deleteFrom('event_attendance').where('event_id', '=', id).where('source', '=', 'scoutstracker').where('st_section', '=', sectionId).execute()
    }
    for (const s of o.signups ?? []) {
      if (s.status === INVITED) { count('invitations not yet answered (not stored)'); continue }
      const member = memberIds.get(s.memberid)
      const answer = ANSWERS[s.status]
      if (!member || !answer) { count('sign-ups skipped (not on the roster, or an unknown answer)'); continue }
      await tx.insertInto('event_signup').values({
        event_id: id, member_id: member, answer, st_status: s.status, at: new Date(s.when ?? o.date),
        guests: typeof s.guests === 'number' ? s.guests : Array.isArray(s.guests) ? s.guests.length : 0, source: 'scoutstracker', st_section: sectionId,
      }).onConflict((oc) => oc.doNothing()).execute()
      count('sign-ups')
    }
    if (first) await tx.deleteFrom('event_cost_override').where('event_id', '=', id).where('source', '=', 'scoutstracker').where('st_section', '=', sectionId).execute()
    for (const ov of o.cost?.overrides ?? []) {
      const member = memberIds.get(ov.memberid)
      if (!member || typeof ov.cost !== 'number' || ov.cost < 0) { count('price overrides skipped'); continue }
      await tx.insertInto('event_cost_override').values({ event_id: id, member_id: member, cents: Math.round(ov.cost * 100), source: 'scoutstracker', st_section: sectionId })
        .onConflict((oc) => oc.doNothing()).execute()
      count('price overrides')
    }
    for (const a of o.attendees ?? []) {
      const member = memberIds.get(a.memberid)
      if (!member) { count('attendance skipped (not on the roster)'); continue }
      await tx.insertInto('event_attendance').values({ event_id: id, member_id: member, source: 'scoutstracker', st_section: sectionId }).onConflict((oc) => oc.doNothing()).execute()
      count('attendance')
    }
  }
  await importPayments(tx, globals, memberIds, count)
  await importForms(tx, globals, memberIds, count, sectionId)
  if (seal) await importConsent(tx, globals, memberIds, seal, count)
  return report
}

async function importPayments(tx: Transaction<Database>, globals: Record<string, unknown>, memberIds: Map<number, number>, count: (k: string, n?: number) => void) {
  const ledgers = (globals.g_mapMapMapLedgerPayments ?? {}) as Record<string, Record<string, Record<string, StLedgerRow>>>
  const events = await eventsBySt(tx)
  for (const byTransaction of Object.values(ledgers))
    for (const rows of Object.values(byTransaction ?? {}))
      for (const r of Object.values(rows ?? {})) {
        if (r?.type !== DEPOSIT) continue
        const member = memberIds.get(r.memberid)
        const c = Math.round(Number(r.amount) * 100)
        if (!member || !c) { count('payments skipped (not on the roster, or zero)'); continue }
        const deposit = r.category === 'Deposit'
        await tx.insertInto('payment').values({
          member_id: member, event_id: events.get(String(r.outingid)) ?? null, cents: c,
          method: deposit ? 'other' : (METHODS[r.category ?? ''] ?? 'other'), deposit,
          on_day: new Date(r.when).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }),
          notes: (r.notes ?? '').trim(), recorded_by_person: null, st_transaction_id: String(r.transactionid), source: 'scoutstracker',
        }).onConflict((oc) => oc.doNothing()).execute()
        count(c > 0 ? 'payments' : 'refunds')
      }
}

// Activity application forms (ScoutsTracker's "aaf"): ticks are 1, risk
// category 1-3 is low, medium, high; the submission and approval carry the
// signer's name and time.
interface StForm {
  formid: number; outingid: number; type?: string
  fields?: Record<string, unknown> & { memberincharge?: { memberid?: number }; riskcategory?: number; programdescription?: string; transportation?: string; needsconsent?: boolean }
  submission?: { name?: string; timestamp?: number } | null; approval?: { name?: string; timestamp?: number } | null
}
const RISKS = { 1: 'low', 2: 'medium', 3: 'high' } as const

async function importForms(tx: Transaction<Database>, globals: Record<string, unknown>, memberIds: Map<number, number>, count: (k: string, n?: number) => void, sectionId = 3) {
  const { ACTIVITY_CHECKLIST } = await import('shared')
  const events = await eventsBySt(tx)
  const memberNames = new Map((await tx.selectFrom('member').select(['id', 'first_name', 'last_name']).execute()).map((m) => [m.id, `${m.first_name} ${m.last_name}`.trim()]))
  const on = (v: unknown) => v === 1 || v === true
  let heading: Record<string, string> | null = null
  for (const o of Object.values((globals.g_mapOutings ?? {}) as Record<string, { outingid: number; applicationforms?: StForm[] }>)) {
    const eventId = events.get(String(o.outingid))
    for (const f of o.applicationforms ?? []) {
      if (!eventId || (f.type && f.type !== 'aaf')) { count('activity forms skipped'); continue }
      const fields = f.fields ?? {}
      if (fields.council || fields.group) heading = { council: String(fields.council ?? ''), area: String(fields.area ?? ''), group: String(fields.group ?? ''), section: String(fields.name ?? '') }
      const at = (s: { timestamp?: number } | null | undefined) => (s && typeof s.timestamp === 'number' ? new Date(s.timestamp) : null)
      const values = {
        event_id: eventId,
        status: at(f.approval) ? ('approved' as const) : at(f.submission) ? ('submitted' as const) : ('draft' as const),
        checklist: ACTIVITY_CHECKLIST.map(([k]) => k as string).filter((k) => fields[k] === 1 || fields[k] === true),
        risk: RISKS[fields.riskcategory as 1 | 2 | 3] ?? null,
        program: String(fields.programdescription ?? '').trim(),
        transportation: String(fields.transportation ?? '').trim(),
        leader_in_charge: memberIds.get(Number(fields.memberincharge?.memberid)) ?? null,
        needs_consent: fields.needsconsent === true,
        emergency_contact: typeof fields.emergencyselector === 'number' ? (memberNames.get(memberIds.get(fields.emergencyselector) ?? -1) ?? '') : String(fields.emergencyselector ?? '').trim(),
        international: on(fields.international), tour_permit: on(fields.tourpermit), two_scouter: on(fields.twoscouter),
        submitted_at: at(f.submission), submitted_by: (f.submission?.name ?? '').trim(),
        decided_at: at(f.approval), decided_by: (f.approval?.name ?? '').trim(),
        submitted_by_person: null, decided_by_person: null,
        st_form_id: String(f.formid), source: 'scoutstracker' as const,
      }
      // A form changed here since the last import stays as it is.
      const here = await tx.selectFrom('activity_form').select(['source', 'st_form_id']).where('event_id', '=', eventId).executeTakeFirst()
      if (here?.source === 'tracker') { count('activity forms kept (changed here)'); continue }
      // A shared event can carry a form in each section's record of it: the one already here stays.
      if (here && here.st_form_id !== String(f.formid)) { count('activity forms skipped (the event has another)'); continue }
      const { event_id: _e, ...update } = values
      await tx.insertInto('activity_form').values(values).onConflict((oc) => oc.column('event_id').doUpdateSet(update)).execute()
      count('activity forms')
    }
  }
  // The troop's heading, from the forms, when it has not been set here.
  if (heading)
    for (const [k, value] of Object.entries(heading)) {
      const key = k === 'section' && sectionId !== 3 ? `section.${sectionId}` : k
      await tx.insertInto('troop_setting').values({ key, value: value.trim() }).onConflict((oc) => oc.column('key').doNothing()).execute()
    }
}

// Consent forms: one per youth per event, the details sealed. ScoutsTracker
// keeps the three consent ticks as 1, and the parent's typed name and e-mail.
interface StConsent { memberid: number; when?: number; fields?: Record<string, unknown>; signername?: string; signeremail?: string }

async function importConsent(tx: Transaction<Database>, globals: Record<string, unknown>, memberIds: Map<number, number>, seal: Sealer, count: (k: string, n?: number) => void) {
  const events = await eventsBySt(tx)
  for (const o of Object.values((globals.g_mapOutings ?? {}) as Record<string, { outingid: number; consentforms?: StConsent[] }>)) {
    const eventId = events.get(String(o.outingid))
    for (const c of o.consentforms ?? []) {
      const member = memberIds.get(c.memberid)
      const f = c.fields ?? {}
      const text = (...keys: string[]) => keys.map((k) => String(f[k] ?? '').trim()).filter(Boolean).join(', ')
      const agreed = (['attending', 'voluntary', 'verified'] as const).filter((k) => f[`consent${k}`] === 1)
      const signer = String(c.signername ?? f.signername ?? '').trim()
      if (!eventId || !member || agreed.length < 3 || !signer) { count('consent forms skipped (unsigned, or not on the roster)'); continue }
      const here = await tx.selectFrom('consent_form').select('source').where('event_id', '=', eventId).where('member_id', '=', member).executeTakeFirst()
      if (here?.source === 'tracker') { count('consent forms kept (signed here)'); continue }
      const values = {
        agreed: [...agreed], signer_name: signer, signer_email: String(c.signeremail ?? f.signeremail ?? '').trim().toLowerCase(), signed_by_person: null,
        signed_at: new Date(typeof c.when === 'number' ? c.when : Date.now()), source: 'scoutstracker' as const,
        details: seal.seal({
          medical: text('medical'), emergencyName: text('contactname'), emergencyPhone: text('contactphone', 'contactmobile'),
          youthPhone: text('youthmobile', 'youthphone'), address: text('addressstreet', 'addresscity', 'addressprovince', 'addresspostalcode'),
        }),
      }
      await tx.insertInto('consent_form').values({ event_id: eventId, member_id: member, ...values })
        .onConflict((oc) => oc.columns(['event_id', 'member_id']).doUpdateSet(values)).execute()
      count('consent forms')
    }
  }
}
