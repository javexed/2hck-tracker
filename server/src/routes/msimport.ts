// IT: bringing registrations and training over from MyScouts (Scouts Canada's register), from a page.
// The server signs in to MyScouts with what is typed (a browser without a window; import/myscouts-copy.ts),
// runs its reports as CSV, works out what loading would change, and loads it when told to.
// A "scan" copies every report the sign-in is offered and keeps the copy on the server for review,
// so a sign-in that sees more (a whole group) can be looked over before anything is built on it.
// One run at a time. The sign-in lives in this process's memory only while the copy runs, and is never in
// a file or a log. When the person asks for it to be kept, it is sealed with the data key in the database,
// and the daily update signs in with it once a day and loads what it finds: registration, numbers and
// training are refreshed, and anything a person has to settle goes on the "to decide" list. A sign-in
// MyScouts refuses is not tried again until it is saved anew. Only for people with "it", as themselves.
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { Kysely } from 'kysely'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { Type } from 'typebox'
import { MyScoutsDecide, MyScoutsStart, MyScoutsState, Problem } from 'shared'
import type { Me } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { wall } from '../wallclock.js'
import { audit, has, syncStay } from '../rules.js'
import type { MsCopier, MsReport } from '../import/myscouts-copy.js'
import { importMyScouts, type MyScoutsReport } from '../import/myscouts.js'

export interface MsImporter {
  enabled: boolean
  /** Holds the copy of a run under way (run/) and the scans kept for review (scans/). */
  dir: string
  copier: (root: string) => Promise<MsCopier>
  /** How long a finished copy waits to be loaded before it is thrown away. */
  keepMs?: number
  /** Run the daily update by itself (off in tests, which start it by hand). */
  daily?: boolean
}

/** The hour of the morning, Toronto time, from which the daily update runs. */
const DAILY_HOUR = 5
interface Kept { name: string; password: string }

const ROLLBACK = new Error('preview only')
const first = (e: unknown) => String(e instanceof Error ? e.message : e).split('\n')[0]!.slice(0, 200)
const found = (r: MyScoutsReport) => ({ counts: Object.entries(r.counts).sort(([a], [b]) => a.localeCompare(b)).map(([what, n]) => ({ what, n })), lists: r.lists })

export function myScoutsRoutes(db: Kysely<Database>, opts: MsImporter, sealer: Sealer): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    const allowed = (req: FastifyRequest) => !!req.me && req.me.id === req.realMe?.id && has(req.me, 'it')
    const run = `${opts.dir}/run`
    const kept = `${opts.dir}/scans`
    const fresh = (): MyScoutsState => ({ enabled: opts.enabled, stage: 'idle', mode: 'check', startedBy: '', startedAt: null, endedAt: null, now: '', reports: [], orgs: [], preview: null, result: null, problem: '', scans: [], decisions: [], saved: [] })

    let state = fresh()
    let detail: MsReport[] = []
    let busy = false
    let expiry: NodeJS.Timeout | null = null

    async function scans(): Promise<MyScoutsState['scans']> {
      const out: MyScoutsState['scans'] = []
      for (const id of existsSync(kept) ? await readdir(kept) : []) {
        try {
          const s = JSON.parse(await readFile(`${kept}/${id}/scan.json`, 'utf8')) as { savedAt: string; by: string; reports: MsReport[] }
          out.push({ id, savedAt: s.savedAt, by: s.by, reports: s.reports.filter((r) => r.ok).length, rows: s.reports.reduce((n, r) => n + r.rows, 0) })
        } catch { /* not a scan */ }
      }
      return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    }
    const SAYS = { tracker_only: 'Active in the tracker, not on the MyScouts list', myscouts_only: 'On the MyScouts list, not in the tracker', not_active: 'On the MyScouts list, not active in this section in the tracker', status: 'Active in the tracker' }
    async function decisions(): Promise<MyScoutsState['decisions']> {
      const rows = await db.selectFrom('myscouts_decision').leftJoin('section', 'section.id', 'myscouts_decision.section_id')
        .select(['myscouts_decision.id', 'myscouts_decision.kind', 'myscouts_decision.name', 'myscouts_decision.member_id', 'myscouts_decision.detail', 'myscouts_decision.changed', 'section.name as section'])
        .where('decided', 'is', null).orderBy('myscouts_decision.kind').orderBy('myscouts_decision.name').execute()
      return rows.map((d) => ({ id: d.id, kind: d.kind, name: d.name, memberId: d.member_id, section: d.section ?? '', says: [[SAYS[d.kind], d.kind === 'status' ? `, but MyScouts shows the registration as "${String(d.detail.status ?? '')}"` : '', typeof d.detail.role === 'string' && d.detail.role ? ` (${d.detail.role})` : ''].join(''), d.changed].filter(Boolean).join('. ') }))
    }
    async function saved(): Promise<MyScoutsState['saved']> {
      const rows = await db.selectFrom('myscouts_login').selectAll().orderBy('id').execute()
      return rows.map((r) => ({
        id: r.id, name: `${sealer.open<Kept>(r.secret).name.slice(0, 2)}…`, savedBy: r.saved_by, savedAt: r.saved_at.toISOString(),
        lastRunAt: r.last_run_at?.toISOString() ?? null, lastOk: r.last_ok, lastSays: r.last_says, paused: r.paused,
      }))
    }
    /** Keeps a sign-in MyScouts has just accepted: a new one, or the same user name with what was typed now. Its first daily run is tomorrow. */
    async function keep(creds: Kept, by: string) {
      const rows = await db.selectFrom('myscouts_login').select(['id', 'secret']).execute()
      const same = rows.find((r) => sealer.open<Kept>(r.secret).name.toLowerCase() === creds.name.toLowerCase())
      const set = { secret: sealer.seal(creds), saved_by: by, saved_at: new Date(), last_run_at: new Date(), last_ok: null, last_says: '', paused: false }
      if (same) await db.updateTable('myscouts_login').set(set).where('id', '=', same.id).execute()
      else await db.insertInto('myscouts_login').values(set).execute()
    }
    const shown = async () => ({ ...state, scans: await scans(), decisions: await decisions(), saved: await saved() })
    async function tidy() {
      if (expiry) clearTimeout(expiry)
      expiry = null
      await rm(run, { recursive: true, force: true }).catch(() => {})
    }
    async function fail(problem: string) {
      state.stage = 'failed'; state.problem = problem; state.now = 'Stopped.'; state.endedAt = new Date().toISOString()
      await tidy()
    }
    function background(work: () => Promise<void>) {
      busy = true
      void work().catch(async (e) => { app.log.error({ err: first(e) }, 'myscouts import'); await fail(first(e)) }).finally(() => { busy = false })
    }
    const tell = {
      say: (line: string) => { state.now = line[0]!.toUpperCase() + line.slice(1) },
      report: (r: MsReport) => { detail.push(r); state.reports.push({ name: r.name, ok: r.ok, line: r.line }) },
    }
    async function shut(copier: MsCopier) {
      await copier.close().catch(() => {})
      await rm(`${opts.dir}/.browser`, { recursive: true, force: true }).catch(() => {})
    }

    /**
     * The daily update: each kept sign-in in turn copies the two reports and loads them. `due` leaves out those
     * already run today. Returns false when there is nothing to do or something else is under way.
     */
    async function daily(by: string, due: boolean, now = new Date()) {
      if (!opts.enabled || busy || state.stage === 'copying' || state.stage === 'loading' || state.stage === 'ready') return false
      const today = Math.floor(wall(now) / 86400000)
      const rows = (await db.selectFrom('myscouts_login').selectAll().where('paused', '=', false).orderBy('id').execute())
        .filter((r) => !due || !r.last_run_at || Math.floor(wall(r.last_run_at) / 86400000) < today)
      if (!rows.length) return false
      await tidy()
      state = { ...fresh(), stage: 'copying', startedBy: by, startedAt: new Date().toISOString(), now: 'Starting the browser' }
      background(async () => {
        let last: MyScoutsReport | null = null
        let wrong = ''
        for (const row of rows) {
          const mark = (ok: boolean, says: string, paused = false) => db.updateTable('myscouts_login').set({ last_run_at: new Date(), last_ok: ok, last_says: says, paused }).where('id', '=', row.id).execute()
          detail = []; state.reports = []
          try {
            const copier = await opts.copier(opts.dir)
            const out = await copier.copy(sealer.open<Kept>(row.secret), run, 'needed', tell).finally(() => shut(copier))
            if (out.status === 'signin') {
              wrong = 'MyScouts did not accept a saved sign-in. It will not be tried again until it is saved anew.'
              await mark(false, `MyScouts did not accept this sign-in.${out.says ? ` It says: "${out.says}"` : ''}`, true)
              await audit(db, null, 'myscouts daily update: sign-in refused', { login: row.id })
            } else if (out.status === 'failed') {
              wrong = `${out.why[0]!.toUpperCase()}${out.why.slice(1)}.`
              await mark(false, wrong)
            } else {
              state.orgs = out.orgs
              state.now = 'Loading registrations and training'
              // All of it, or none of it.
              const report = await db.transaction().execute((tx) => importMyScouts(tx, run))
              last = report
              const changed = Object.values(report.counts).reduce((a, b) => a + b, 0)
              await mark(true, `Loaded: ${out.orgs.join(', ') || 'no sections named'} (${changed} ${changed === 1 ? 'line' : 'lines'} in the summary).`)
              await audit(db, null, 'myscouts daily update loaded', { login: row.id, by, counts: report.counts })
            }
          } catch (e) {
            wrong = first(e)
            app.log.error({ err: wrong }, 'myscouts daily update')
            await mark(false, wrong)
          }
          await rm(run, { recursive: true, force: true }).catch(() => {})
        }
        if (!last) return fail(`${wrong} Nothing was changed.`)
        state.result = found(last); state.stage = 'done'; state.now = wrong ? `Loaded, but: ${wrong}` : 'Loaded.'; state.endedAt = new Date().toISOString()
        await tidy()
      })
      return true
    }
    // Looked at every ten minutes; runs once a day, from five in the morning.
    const clock = opts.enabled && opts.daily
      ? setInterval(() => { const now = new Date(); if (Math.floor((wall(now) % 86400000) / 3600000) >= DAILY_HOUR) void daily('Daily update', true, now).catch((e) => app.log.error({ err: first(e) }, 'myscouts daily update')) }, 600_000)
      : null
    clock?.unref()

    /** What loading this copy would change, with nothing written. */
    async function preview() {
      let out: MyScoutsReport | null = null
      try { await db.transaction().execute(async (tx) => { out = await importMyScouts(tx, run); throw ROLLBACK }) }
      catch (e) { if (e !== ROLLBACK) throw e }
      return found(out!)
    }

    app.get('/api/it/import/myscouts', { schema: { response: { 200: MyScoutsState, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      return shown()
    })

    app.post('/api/it/import/myscouts', { schema: { body: MyScoutsStart, response: { 202: MyScoutsState, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      if (!opts.enabled) return reply.code(404).send({ error: 'the import is not switched on for this server' })
      if (busy || state.stage === 'copying' || state.stage === 'loading') return reply.code(409).send({ error: 'an import is already under way' })
      if (state.stage === 'ready') return reply.code(409).send({ error: 'a copy is waiting: load it or throw it away first' })
      await tidy()
      const me: Me = req.me!
      const { mode } = req.body
      // Held here only until the copy has run.
      let creds: { name: string; password: string } | null = { name: req.body.name.trim(), password: req.body.password }
      state = { ...fresh(), stage: 'copying', mode, startedBy: me.name, startedAt: new Date().toISOString(), now: 'Starting the browser' }
      detail = []
      await audit(db, me, 'myscouts import started', { mode })
      background(async () => {
        let copier: MsCopier
        try { copier = await opts.copier(opts.dir) }
        catch (e) { creds = null; return fail(/executable doesn't exist|playwright/i.test(String(e)) ? 'This server has no browser to sign in with: it was not built with the import switched on.' : `The browser did not start: ${first(e)}`) }
        const out = await copier.copy(creds!, run, mode === 'scan' ? 'all' : 'needed', tell).catch(async (e) => { creds = null; await shut(copier); throw e })
        await shut(copier)
        if (out.status === 'copied' && req.body.keep) { await keep(creds!, me.name); await audit(db, me, 'myscouts sign-in kept for the daily update', {}) }
        creds = null
        if (out.status === 'signin') return fail(`MyScouts did not accept that user name and password.${out.says ? ` It says: "${out.says}"` : ''}`)
        if (out.status === 'failed') return fail(`${out.why[0]!.toUpperCase()}${out.why.slice(1)}. Nothing was changed.`)
        state.orgs = out.orgs
        state.now = 'Working out what would change'
        // A scan from a sign-in that is offered neither report the import reads still gets kept: that is what it is for.
        const would = await preview().catch((e) => (mode === 'scan' ? null : Promise.reject(e)))
        state.preview = would
        if (mode === 'scan') {
          const id = new Date().toISOString().replace(/[:.]/g, '-')
          await writeFile(`${run}/scan.json`, JSON.stringify({ savedAt: new Date().toISOString(), by: me.name, orgs: out.orgs, reports: detail, wouldChange: would }, null, 1), { mode: 0o600 })
          await mkdir(kept, { recursive: true, mode: 0o700 })
          await rename(run, `${kept}/${id}`)
          state.stage = 'saved'; state.now = 'Scanned and kept for review. Nothing in the tracker was changed.'; state.endedAt = new Date().toISOString()
          await audit(db, me, 'myscouts scan kept', { id, reports: detail.filter((r) => r.ok).length })
          return
        }
        state.stage = 'ready'; state.now = 'Copied. Nothing in the tracker has been changed yet.'
        // A copy nobody loads is not left lying on the server.
        expiry = setTimeout(() => { if (!busy && state.stage === 'ready') void tidy().then(() => { state = { ...fresh(), stage: 'failed', problem: 'The copy waited too long to be loaded and was thrown away. Nothing was changed.', now: 'Stopped.' } }) }, opts.keepMs ?? 30 * 60_000)
        expiry.unref()
      })
      return reply.code(202).send(await shown())
    })

    app.post('/api/it/import/myscouts/load', { schema: { response: { 202: MyScoutsState, 403: Problem, 409: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      if (busy || state.stage !== 'ready' || !existsSync(run)) return reply.code(409).send({ error: 'there is no copy ready to load' })
      const me: Me = req.me!
      state.stage = 'loading'; state.now = 'Loading registrations and training'
      background(async () => {
        if (expiry) clearTimeout(expiry)
        // All of it, or none of it.
        const report = await db.transaction().execute((tx) => importMyScouts(tx, run))
        state.result = found(report); state.preview = null; state.stage = 'done'; state.now = 'Loaded.'; state.endedAt = new Date().toISOString()
        await audit(db, me, 'myscouts import loaded', { counts: report.counts })
        await tidy()
      })
      return reply.code(202).send(await shown())
    })

    app.delete('/api/it/import/myscouts', { schema: { response: { 200: MyScoutsState, 403: Problem, 409: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      if (busy) return reply.code(409).send({ error: 'wait for it to finish' })
      const had = state.stage === 'ready'
      await tidy()
      state = fresh()
      if (had) await audit(db, req.me!, 'myscouts import thrown away', {})
      return shown()
    })

    app.post('/api/it/import/myscouts/saved/run', { schema: { response: { 202: MyScoutsState, 403: Problem, 409: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      if (!(await daily(req.me!.name, false))) return reply.code(409).send({ error: 'nothing to run: no saved sign-in is ready, or an import is under way' })
      await audit(db, req.me!, 'myscouts daily update started by hand', {})
      return reply.code(202).send(await shown())
    })

    app.delete('/api/it/import/myscouts/saved/:id', { schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }) }), response: { 200: MyScoutsState, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const gone = await db.deleteFrom('myscouts_login').where('id', '=', req.params.id).returning('id').executeTakeFirst()
      if (!gone) return reply.code(404).send({ error: 'no such saved sign-in' })
      await audit(db, req.me!, 'myscouts saved sign-in forgotten', { login: gone.id })
      return shown()
    })

    app.delete('/api/it/import/myscouts/scans/:id', { schema: { params: Type.Object({ id: Type.String({ pattern: '^[0-9TZ-]{10,40}$' }) }), response: { 200: MyScoutsState, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      // The name is checked by its pattern; and once more that it stays inside the folder of kept scans.
      const root = resolve(kept)
      const scan = resolve(root, req.params.id)
      if (!scan.startsWith(root + sep) || !existsSync(join(scan, 'scan.json'))) return reply.code(404).send({ error: 'no such scan' })
      await rm(scan, { recursive: true, force: true })
      await audit(db, req.me!, 'myscouts scan removed', { id: req.params.id })
      return shown()
    })

    // Settling one difference. Works whether or not this server has the import switched on: the list is in the database.
    app.post('/api/it/import/myscouts/decisions/:id', { schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }) }), body: MyScoutsDecide, response: { 200: MyScoutsState, 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const me: Me = req.me!
      const d = await db.selectFrom('myscouts_decision').selectAll().where('id', '=', req.params.id).where('decided', 'is', null).executeTakeFirst()
      if (!d) return reply.code(404).send({ error: 'that has already been settled' })
      const { action } = req.body
      const today = new Date().toISOString().slice(0, 10)
      let memberId = d.member_id
      if (action === 'inactive') {
        if ((d.kind !== 'tracker_only' && d.kind !== 'status') || !d.member_id) return reply.code(400).send({ error: 'that cannot be done for this one' })
        const m = await db.selectFrom('member').select(['id', 'section_id']).where('id', '=', d.member_id).executeTakeFirstOrThrow()
        // Their record sits in this section: they have left. Otherwise only their time in this section ends.
        if (m.section_id === d.section_id || !d.section_id || d.kind === 'status') { await db.updateTable('member').set({ status: 'withdrawn', left_on: today, updated_at: new Date() }).where('id', '=', m.id).execute(); await syncStay(db, m.id) }
        else await db.updateTable('member_section').set({ status: 'withdrawn', left_on: today }).where('member_id', '=', m.id).where('section_id', '=', d.section_id!).where('status', '=', 'active').execute()
      } else if (action === 'add') {
        if (d.kind !== 'myscouts_only' || !d.section_id) return reply.code(400).send({ error: 'that cannot be done for this one' })
        const x = d.detail as { firstName?: string; lastName?: string; number?: string; youth?: boolean; status?: string; year?: string }
        const youth = x.youth !== false
        memberId = (await db.insertInto('member').values({
          first_name: x.firstName?.trim() || d.name, last_name: x.lastName?.trim() ?? '', kind: youth ? 'youth' : 'leader', role: youth ? 'scout' : 'scouter', section_id: d.section_id,
          membership_number: x.number || null, joined_on: today, registration_status: x.status || null, registration_year: x.year || null, renewed_next_year: null, registration_seen_on: today,
          st_id: null, patrol_id: null, birthdate: null, left_on: null, scouting_since: null, private_details: null, st_person_id: null,
        }).returning('id').executeTakeFirstOrThrow()).id
        await syncStay(db, memberId)
      }
      await db.updateTable('myscouts_decision').set({ decided: action === 'leave' ? 'left' : 'done', decided_by: me.name, decided_at: new Date(), member_id: memberId, answered_as: JSON.stringify(d.detail), changed: '' }).where('id', '=', d.id).execute()
      await audit(db, me, 'myscouts difference settled', { decision: d.id, kind: d.kind, action, member: memberId })
      return shown()
    })

    app.addHook('onClose', async () => { if (clock) clearInterval(clock); await tidy() })
  }
}
