// IT: bringing the group's records over from ScoutsTracker, from a page. The server signs in to
// ScoutsTracker with what is typed (a browser without a window; import/copy.ts), copies each section
// chosen into a folder of its own, works out what loading would change, and loads it when told to.
// One run at a time. The sign-in lives in this process's memory only while the run needs it: never in
// the database, a file or a log. Only for people with "it", as themselves (never as a stand-in).
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { Kysely } from 'kysely'
import { rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { ImportRetry, ImportStart, ImportState, IMPORT_SECTIONS, Problem } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit, has } from '../rules.js'
import type { Me } from 'shared'
import type { Copier } from '../import/copy.js'
import { importCopy, type SectionKey } from '../import/scoutstracker.js'
import { importFiles } from '../import/files.js'
import { importQualifications } from '../import/qualifications.js'

export interface Importer {
  enabled: boolean
  /** Where the copy sits while a run is under way. Removed when the run ends. */
  dir: string
  copier: (root: string) => Promise<Copier>
  /** How long a finished copy waits to be loaded before it is thrown away. */
  keepMs?: number
}

const NAMES: Record<SectionKey, string> = { beavers: 'Beavers', cubs: 'Cubs', scouts: 'Scouts', venturers: 'Venturers', rovers: 'Rovers', group: 'Group' }
const ROLLBACK = new Error('preview only')
const counts = (report: Record<string, number>) => Object.entries(report).sort(([a], [b]) => a.localeCompare(b)).map(([what, n]) => ({ what, n }))
const first = (e: unknown) => String(e instanceof Error ? e.message : e).split('\n')[0]!.slice(0, 200)

export function importRoutes(db: Kysely<Database>, seal: Sealer, opts: Importer): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    const allowed = (req: FastifyRequest) => !!req.me && req.me.id === req.realMe?.id && has(req.me, 'it')
    const fresh = (): ImportState => ({ enabled: opts.enabled, stage: 'idle', startedBy: '', startedAt: null, endedAt: null, now: '', sections: [], canRetry: false, preview: null, result: null, problem: '' })

    let state = fresh()
    let creds: { email: string; password: string; terms: boolean } | null = null
    let copier: Copier | null = null
    let busy = false
    let expiry: NodeJS.Timeout | null = null
    const row = (key: SectionKey) => state.sections.find((s) => s.key === key)!
    const copied = () => state.sections.filter((s) => s.status === 'copied' || s.status === 'loaded').map((s) => s.key)

    async function tidy() {
      if (expiry) clearTimeout(expiry)
      expiry = null
      creds = null
      const c = copier
      copier = null
      await c?.close().catch(() => {})
      await rm(opts.dir, { recursive: true, force: true }).catch(() => {})
    }
    async function fail(problem: string) {
      state.stage = 'failed'; state.problem = problem; state.now = 'Stopped.'; state.endedAt = new Date().toISOString(); state.canRetry = false
      await tidy()
    }
    /** Runs in the background; the page asks how it is going. */
    function background(work: () => Promise<void>) {
      busy = true
      void work().catch(async (e) => { app.log.error({ err: first(e) }, 'scoutstracker import'); await fail(first(e)) }).finally(() => { busy = false })
    }

    /** One section. Returns true when there is no point trying the others (the sign-in itself did not work). */
    async function copyOne(key: SectionKey, pin: string) {
      const s = row(key)
      s.status = 'copying'; s.line = 'starting'; state.now = `${NAMES[key]}: starting`
      await rm(`${opts.dir}/${key}`, { recursive: true, force: true })
      const out = await copier!.copy(key, { ...creds!, pin }, `${opts.dir}/${key}`, (line) => { s.line = line; state.now = `${NAMES[key]}: ${line}` })
      if (out.status === 'copied') { s.status = 'copied'; s.line = out.line; return false }
      if (out.status === 'pin') { s.status = 'pin'; s.line = 'ScoutsTracker says the security PIN is incorrect for this login.'; return false }
      if (out.status === 'no-pin') { s.status = 'no-pin'; s.line = 'This login has no security PIN set in ScoutsTracker, so it cannot be opened from here.'; return false }
      s.status = 'failed'; s.line = out.why
      app.log.warn({ section: key, steps: out.trace.length }, 'scoutstracker import: a section was not copied')
      return out.stop
    }

    /** After copying: forget the sign-in unless a PIN is still to be tried again, then work out what loading would change. */
    async function afterCopy() {
      state.canRetry = state.sections.some((s) => s.status === 'pin')
      if (!state.canRetry) { creds = null; const c = copier; copier = null; await c?.close().catch(() => {}) }
      const keys = copied()
      if (!keys.length) {
        if (state.canRetry) { state.stage = 'ready'; state.now = 'Nothing copied yet: the security PIN was refused.'; state.preview = null; keep(); return }
        return fail('Nothing could be copied from ScoutsTracker.')
      }
      state.now = 'Working out what would change'
      const found: NonNullable<ImportState['preview']> = []
      try {
        await db.transaction().execute(async (tx) => {
          for (const key of keys) found.push({ section: NAMES[key], counts: counts(await importCopy(tx, seal, `${opts.dir}/${key}`, key)) })
          throw ROLLBACK
        })
      } catch (e) { if (e !== ROLLBACK) throw e }
      state.preview = found; state.stage = 'ready'; state.now = 'Copied. Nothing in the tracker has been changed yet.'
      keep()
    }
    /** A copy nobody loads is not left lying on the server. */
    function keep() {
      if (expiry) clearTimeout(expiry)
      expiry = setTimeout(() => { if (!busy && state.stage === 'ready') void tidy().then(() => { state = { ...fresh(), stage: 'failed', problem: 'The copy waited too long to be loaded and was thrown away. Nothing was changed.', now: 'Stopped.' } }) }, opts.keepMs ?? 30 * 60_000)
      expiry.unref()
    }

    app.get('/api/it/import/scoutstracker', { schema: { response: { 200: ImportState, 403: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      return state
    })

    app.post('/api/it/import/scoutstracker', { schema: { body: ImportStart, response: { 202: ImportState, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      if (!opts.enabled) return reply.code(404).send({ error: 'the import is not switched on for this server' })
      if (busy || state.stage === 'copying' || state.stage === 'loading') return reply.code(409).send({ error: 'an import is already under way' })
      if (state.stage === 'ready') return reply.code(409).send({ error: 'a copy is waiting: load it or throw it away first' })
      await tidy()
      const me: Me = req.me!
      const { email, password, pin } = req.body
      state = { ...fresh(), stage: 'copying', startedBy: me.name, startedAt: new Date().toISOString(), now: 'Starting the browser', sections: IMPORT_SECTIONS.filter((k) => req.body.sections.includes(k)).map((key) => ({ key, status: 'waiting' as const, line: '' })) }
      creds = { email: email.trim(), password, terms: true }
      await audit(db, me, 'scoutstracker import started', { sections: state.sections.map((s) => s.key), acceptedTerms: true })
      background(async () => {
        try { copier = await opts.copier(opts.dir) }
        catch (e) { return fail(/executable doesn't exist|playwright/i.test(String(e)) ? 'This server has no browser to sign in with: it was not built with the import switched on.' : `The browser did not start: ${first(e)}`) }
        for (const s of state.sections) {
          if (await copyOne(s.key, pin)) {
            for (const rest of state.sections) if (rest.status === 'waiting') { rest.status = 'failed'; rest.line = 'Not tried.' }
            break
          }
        }
        await afterCopy()
      })
      return reply.code(202).send(state)
    })

    app.post('/api/it/import/scoutstracker/retry', { schema: { body: ImportRetry, response: { 202: ImportState, 403: Problem, 409: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const s = state.sections.find((x) => x.key === req.body.section)
      if (busy || state.stage !== 'ready' || !creds || !copier || s?.status !== 'pin') return reply.code(409).send({ error: 'that section cannot be tried again now' })
      state.stage = 'copying'; state.preview = null
      const { section, pin } = req.body
      background(async () => { await copyOne(section, pin); await afterCopy() })
      return reply.code(202).send(state)
    })

    app.post('/api/it/import/scoutstracker/load', { schema: { response: { 202: ImportState, 403: Problem, 409: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      const keys = copied()
      if (busy || state.stage !== 'ready' || !keys.length || !existsSync(opts.dir)) return reply.code(409).send({ error: 'there is no copy ready to load' })
      const me: Me = req.me!
      state.stage = 'loading'; state.canRetry = false; state.now = 'Loading members, badges and events'
      background(async () => {
        if (expiry) clearTimeout(expiry)
        const c = copier; copier = null; creds = null
        await c?.close().catch(() => {})
        const reports = new Map<SectionKey, Record<string, number>>()
        for (const key of keys) row(key).status = 'loading'
        // Members, badges and events of every section, or of none.
        await db.transaction().execute(async (tx) => {
          for (const key of keys) {
            state.now = `${NAMES[key]}: loading members, badges and events`; row(key).line = 'loading members, badges and events'
            reports.set(key, await importCopy(tx, seal, `${opts.dir}/${key}`, key))
          }
        })
        for (const key of keys) {
          const report = reports.get(key)!
          if (existsSync(`${opts.dir}/${key}/files/index.json`)) {
            state.now = `${NAMES[key]}: attaching files to events`; row(key).line = 'attaching files to events'
            for (const [k, n] of Object.entries(await importFiles(db, `${opts.dir}/${key}`))) report[`files: ${k}`] = n
          }
          state.now = `${NAMES[key]}: qualifications`; row(key).line = 'qualifications'
          for (const [k, n] of Object.entries(await importQualifications(db, `${opts.dir}/${key}`))) report[k] = n
          row(key).status = 'loaded'; row(key).line = 'Loaded.'
        }
        state.result = keys.map((key) => ({ section: NAMES[key], counts: counts(reports.get(key)!) }))
        state.preview = null; state.stage = 'done'; state.now = 'Loaded.'; state.endedAt = new Date().toISOString()
        await audit(db, me, 'scoutstracker import loaded', { sections: keys })
        await tidy()
      })
      return reply.code(202).send(state)
    })

    app.delete('/api/it/import/scoutstracker', { schema: { response: { 200: ImportState, 403: Problem, 409: Problem } } }, async (req, reply) => {
      if (!allowed(req)) return reply.code(403).send(no)
      if (busy) return reply.code(409).send({ error: 'wait for it to finish' })
      const had = state.stage === 'ready'
      await tidy()
      state = fresh()
      if (had) await audit(db, req.me!, 'scoutstracker import thrown away', {})
      return state
    })

    app.addHook('onClose', async () => { await tidy() })
  }
}
