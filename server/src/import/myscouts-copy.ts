// @ts-nocheck: parts of this run inside MyScouts' own pages, against their globals.
// Copies reports out of MyScouts (Scouts Canada's register) as CSV files, into a folder the importer
// reads (import/myscouts.ts). A browser without a window signs in with what the person typed, opens
// the reports page, and runs each report as MyScouts offers it: nothing is changed on MyScouts' side.
// The sign-in is used as given and kept nowhere. Used by the IT page's import from MyScouts.
import { mkdirSync, chmodSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import { parseCsv } from './myscouts.js'

export interface MsCreds { name: string; password: string }
export interface MsReport { name: string; ok: boolean; line: string; rows: number; columns: string[]; /** The choices MyScouts offers for the report, by field name (no values). */ options: string[] }
export type MsOutcome =
  | { status: 'copied'; reports: MsReport[]; orgs: string[] }
  /** MyScouts did not accept the user name and password. */
  | { status: 'signin'; says: string }
  | { status: 'failed'; why: string }
export interface MsTell { say(line: string): void; report(r: MsReport): void }
export interface MsCopier {
  /** which: the two the import reads, or every report this sign-in is offered. */
  copy(creds: MsCreds, dir: string, which: 'needed' | 'all', tell: MsTell): Promise<MsOutcome>
  close(): Promise<void>
}
export const NEEDED = ['MembershipListing', 'TrainingReport']
const REPORTS = 'https://www.myscouts.ca/ca/dashboard/reports'
const first = (e) => String(e).split('\n')[0].slice(0, 160)
const measure = (file) => { const { columns, rows } = parseCsv(readFileSync(file, 'utf8')); return { columns, rows: rows.length } }

/** The real thing. `root` holds the browser's own files while it runs; remove it afterwards. */
export async function myScoutsCopier(root: string): Promise<MsCopier> {
  const { chromium } = await import('playwright')
  mkdirSync(root, { recursive: true, mode: 0o700 }); chmodSync(root, 0o700)
  const context = await chromium.launchPersistentContext(`${root}/.browser`, { headless: true, viewport: { width: 1280, height: 900 } })
  const page = context.pages()[0] ?? (await context.newPage())
  return {
    async copy(creds, dir, which, tell) {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700)
        tell.say('opening MyScouts')
        await page.goto('https://www.myscouts.ca/', { waitUntil: 'load', timeout: 90000 })
        const box = page.locator('#edit-name')
        // MyScouts sometimes holds visitors in a waiting room before its sign-in page.
        for (let i = 0; i < 36 && !(await box.isVisible().catch(() => false)); i++) {
          if (i === 2) tell.say(/queue/i.test(page.url()) ? 'waiting in MyScouts\' queue' : 'waiting for MyScouts\' sign-in page')
          await page.waitForTimeout(5000)
        }
        if (!(await box.isVisible().catch(() => false))) return { status: 'failed', why: 'MyScouts\' sign-in page did not appear' }
        tell.say('signing in to MyScouts')
        await box.fill(creds.name); await page.locator('#edit-pass').fill(creds.password)
        await Promise.all([page.waitForLoadState('load').catch(() => {}), page.locator('#edit-submit').click()])
        await page.waitForTimeout(5000)
        if (await page.locator('#edit-pass').isVisible().catch(() => false)) {
          const says = (await page.locator('.messages, .alert, [role=alert]').allInnerTexts().catch(() => [])).join(' ').replace(/\s+/g, ' ').replace(/^error message\s*/i, '').trim().slice(0, 200)
          return { status: 'signin', says }
        }
        tell.say('opening the reports page')
        await page.goto(REPORTS, { waitUntil: 'load', timeout: 90000 })
        await page.waitForFunction(() => typeof getReport === 'function', null, { timeout: 30000 }).catch(() => {})
        const offered = await page.evaluate(() => [...document.querySelectorAll('[onclick*=getReport], a[href*=getReport]')].map((a) => ((a.getAttribute('onclick') || a.getAttribute('href') || '').match(/getReport\('([^']+)'/) || [])[1]).filter(Boolean)).catch(() => [])
        if (!offered.length) return { status: 'failed', why: 'this MyScouts sign-in is offered no reports' }
        const wanted = [...new Set(offered)].filter((p) => which === 'all' || NEEDED.includes(p.split('/').pop()))
        if (!wanted.length) return { status: 'failed', why: 'this MyScouts sign-in is not offered the membership listing or the training report' }
        const reports = []
        const orgs = new Set()
        for (const path of wanted) {
          const name = path.split('/').pop().replace(/[^\w-]+/g, '_')
          const out = { name, ok: false, line: '', rows: 0, columns: [], options: [] }
          tell.say(`running ${name}`)
          try {
            // The report's page of choices, opened in this same tab (MyScouts would open a new one), then the
            // report itself asked for as CSV the way that page's "Run Report" does, and read here.
            await page.goto(REPORTS, { waitUntil: 'load', timeout: 90000 })
            await page.waitForFunction(() => !!document.getElementById('reportForm'), null, { timeout: 30000 })
            await Promise.all([
              page.waitForNavigation({ waitUntil: 'load', timeout: 90000 }),
              page.evaluate((p) => { const f = document.getElementById('reportForm'); document.getElementById('reportName').value = p; f.target = '_self'; f.submit() }, path),
            ])
            await page.locator('input[name=exportSelect]').first().waitFor({ state: 'attached', timeout: 60000 })
            const got = await page.evaluate(() => {
              const form = document.getElementById('reportForm') ?? document.querySelector('form')
              const options = [...new Set([...form.querySelectorAll('[name]')].filter((e) => e.type !== 'hidden' && e.name).map((e) => `${e.name} (${e.type === 'select-one' ? `${e.options.length} choices` : e.type})`))]
              const orgs = [...(form.querySelector('[name=org_cst_key]')?.options ?? [])].map((o) => o.textContent.trim()).filter(Boolean)
              const csv = [...form.querySelectorAll('input[name=exportSelect]')].find((e) => /csv/i.test(e.value))
              if (csv) csv.checked = true
              return { options, orgs, why: csv ? '' : 'MyScouts does not offer this report as CSV', run: typeof renderReport === 'function' }
            })
            if (!got.why) {
              // The page's own "Run Report" asks for the file; the answer is read here instead of being saved by the browser.
              let done
              const answer = new Promise((r) => { done = r })
              const asks = /\/ssrs\/reports\/?\?/
              await context.route(asks, async (route) => {
                try { const res = await route.fetch({ timeout: 150000 }); done({ status: res.status(), text: await res.text() }) }
                catch (e) { done({ status: 0, text: '', why: first(e) }) }
                await route.abort().catch(() => {})
              })
              try {
                if (got.run) await page.evaluate(() => { renderReport() })
                else await page.getByText('Run Report').first().click()
                const res = await Promise.race([answer, new Promise((r) => setTimeout(() => r({ status: 0, text: '', why: 'Timeout' }), 160000))])
                if (res.why) got.why = res.why
                else if (res.status >= 400) got.why = `MyScouts answered ${res.status}`
                else if (/^\s*</.test(res.text)) got.why = 'MyScouts answered with a page, not the report'
                else got.text = res.text
              } finally { await context.unroute(asks).catch(() => {}) }
            }
            out.options = got.options
            for (const o of got.orgs) orgs.add(o)
            if (got.why) throw new Error(got.why)
            writeFileSync(`${dir}/${name}.csv`, got.text, { mode: 0o600 })
            Object.assign(out, measure(`${dir}/${name}.csv`), { ok: true })
            out.line = `${out.rows} ${out.rows === 1 ? 'row' : 'rows'}, ${out.columns.length} columns`
          } catch (e) { out.line = /Timeout/.test(String(e)) ? 'MyScouts did not hand the report over in time' : first(e) }
          reports.push(out); tell.report(out)
        }
        if (!reports.some((r) => r.ok)) return { status: 'failed', why: 'no report could be copied from MyScouts' }
        return { status: 'copied', reports, orgs: [...orgs] }
      } catch (e) { return { status: 'failed', why: first(e) } }
    },
    async close() { await Promise.race([context.close(), new Promise((r) => setTimeout(r, 15000))]) },
  }
}

/**
 * Development only (MYSCOUTS_COPY_FROM): "copies" CSV files from a folder already on this computer, slowly
 * enough to watch, so the page can be tried without signing in anywhere. The user name "wrong" is refused.
 */
export function folderMsCopier(from: string): MsCopier {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  return {
    async copy(creds, dir, which, tell) {
      tell.say('signing in to MyScouts'); await wait(700)
      if (creds.name === 'wrong') return { status: 'signin', says: 'Sorry, unrecognized username or password.' }
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const reports = []
      for (const f of readdirSync(from).filter((f) => f.endsWith('.csv')).sort()) {
        const name = f.slice(0, -4)
        if (which === 'needed' && !NEEDED.includes(name)) continue
        tell.say(`running ${name}`); await wait(600)
        await cp(`${from}/${f}`, `${dir}/${f}`)
        const m = measure(`${dir}/${f}`)
        const out = { name, ok: true, line: `${m.rows} ${m.rows === 1 ? 'row' : 'rows'}, ${m.columns.length} columns`, ...m, options: [] }
        reports.push(out); tell.report(out)
      }
      return reports.length ? { status: 'copied', reports, orgs: ['A folder on this computer'] } : { status: 'failed', why: 'no report could be copied from MyScouts' }
    },
    async close() {},
  }
}
