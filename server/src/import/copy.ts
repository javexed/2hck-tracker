// @ts-nocheck: most of this runs inside ScoutsTracker's own page, against its globals.
// Copies a group's own records out of ScoutsTracker, one section at a time, into a folder the importer
// reads (import/all.ts). A browser without a window signs in with what the person typed, chooses the
// section, enters the PIN, presses Connect, and reads: nothing is changed on ScoutsTracker's side.
// The sign-in is used as given and kept nowhere. Used by the IT page's import and by copy-cli.ts.
import { writeFileSync, mkdirSync, chmodSync } from 'node:fs'
import { cp } from 'node:fs/promises'
import type { SectionKey } from './scoutstracker.js'

export interface Creds { email: string; password: string; pin: string; /** The person has accepted ScoutsTracker's terms of service. */ terms?: boolean }
export type CopyOutcome =
  | { status: 'copied'; line: string }
  /** ScoutsTracker said "Incorrect PIN" for this section's login. */
  | { status: 'pin' }
  /** The login has no security PIN set in ScoutsTracker, so it cannot be opened from here. */
  | { status: 'no-pin' }
  | { status: 'failed'; why: string; stop: boolean; trace: string[] }
export interface Copier {
  copy(section: SectionKey, creds: Creds, dir: string, say: (line: string) => void): Promise<CopyOutcome>
  close(): Promise<void>
}

const TERMS = 'ScoutsTracker asks for its terms of service to be accepted first, and they were not, so nothing was copied'
const ACCOUNTS = { scouts: 'Scouts (as Scouter)', beavers: 'Beavers (as Scouter)', cubs: 'Cubs (as Scouter)', venturers: 'Venturers (as Scouter)', rovers: 'Rovers (as Scouter)', group: 'Group (as Scouter)' }

/** The real thing. `root` holds the browser's own files while it runs; remove it afterwards. */
export async function scoutsTrackerCopier(root: string): Promise<Copier> {
  const { chromium } = await import('playwright')
  mkdirSync(root, { recursive: true, mode: 0o700 }); chmodSync(root, 0o700)
  const context = await chromium.launchPersistentContext(`${root}/.browser`, { headless: true, viewport: { width: 1280, height: 900 } })
  const page = context.pages()[0] ?? (await context.newPage())
  let pin = ''
  let creds = null
  let say = (line) => {}

  const state = () => page.evaluate(() => {
    const shown = (e) => !!e && e.getBoundingClientRect().height > 0
    const t = typeof g_dbTables === 'object' && g_dbTables ? g_dbTables : {}
    const p = document.querySelector('#pin-validator')
    // What the site itself says in any message box on screen (addresses taken out).
    const says = [...document.querySelectorAll('.lightbox, [id*=lightbox], .ui-popup-active, [role=dialog], .ui-popup-container')].filter(shown).map((e) => e.innerText).join(' ').replace(/\S+@\S+/g, '<address>').replace(/\s+/g, ' ').trim().slice(0, 160)
    return { members: t.Members ? Object.keys(t.Members).length : 0, tables: Object.keys(t).length, pin: shown(p), pinEmpty: !p?.value, path: location.pathname, hash: location.hash, says, badPin: /incorrect pin/i.test(document.body.innerText) }
  }).catch(() => ({ members: 0, tables: 0 }))

  /** Chooses the account, gives the PIN where it is asked for (twice at most), and waits for the records. */
  async function connect(section) {
    await page.goto('https://scoutstracker.ca/scouts/', { waitUntil: 'load' })
    const button = page.getByText('Connect', { exact: true })
    const signIn = page.locator('#welcome-signin')
    await Promise.race([button.first().waitFor({ timeout: 30000 }), signIn.waitFor({ state: 'visible', timeout: 30000 }), page.waitForFunction(() => location.hash === '#eula', null, { timeout: 30000 })]).catch(() => {})
    // A browser ScoutsTracker has not seen before is shown its terms of service first. Accepting them is
    // the person's own act: Accept is pressed only when they have said they accept.
    const onTerms = () => page.evaluate(() => location.hash === '#eula').catch(() => false)
    if (await onTerms()) {
      if (!creds.terms) return { error: TERMS, stop: true }
      say('accepting ScoutsTracker\'s terms of service, as you confirmed')
      // The page's own Accept, then the same word in the box that asks "Do you accept the Terms of Service?".
      for (let i = 0; i < 6 && (await onTerms()); i++) {
        await page.evaluate(() => { const a = [...document.querySelectorAll('a, button')].filter((e) => e.getBoundingClientRect().height > 0 && e.textContent.trim() === 'Accept'); a[a.length - 1]?.click() }).catch(() => {})
        await page.waitForTimeout(2000)
      }
      if (await onTerms()) return { error: 'ScoutsTracker\'s terms of service could not be accepted from here', stop: true }
      await Promise.race([button.first().waitFor({ timeout: 30000 }), signIn.waitFor({ state: 'visible', timeout: 30000 })]).catch(() => {})
    }
    if (!(await button.first().isVisible().catch(() => false)) && !(await signIn.isVisible().catch(() => false))) return { error: 'ScoutsTracker\'s sign-in page did not appear', stop: true }
    if (!(await button.first().isVisible().catch(() => false)) && (await signIn.isVisible().catch(() => false))) {
      // The saved sign-in has lapsed: sign in on ScoutsTracker's own page with what is typed in this terminal.
      say('signing in to ScoutsTracker')
      await page.locator('#input-email0').fill(creds.email)
      await page.locator('#input-password0 input').fill(creds.password)
      await page.locator('#login-remember0').check({ force: true, timeout: 3000 }).catch(() => {})
      await signIn.click()
      // A fresh sign-in opens the Scouts section itself; the list of logins shows on the next visit.
      await Promise.race([button.first().waitFor({ timeout: 60000 }), page.waitForFunction(() => location.hash === '#startpage', null, { timeout: 60000 })]).catch(() => {})
      if (!(await button.first().isVisible().catch(() => false))) { await page.waitForTimeout(5000); await page.goto('https://scoutstracker.ca/scouts/', { waitUntil: 'load' }) }
      try { await button.first().waitFor({ timeout: 60000 }) }
      catch { const s = await state(); return { ...s, error: `sign-in did not reach the list of logins; page ${s.path}${s.hash}${s.says ? `, it says "${s.says}"` : ''}`, stop: true } }
    }
    const list = page.locator('select').filter({ hasText: ACCOUNTS[section] }).first()
    const value = await list.locator('option').filter({ hasText: ACCOUNTS[section] }).first().getAttribute('value')
    const stored = await page.evaluate((v) => { const a = (g_dbTables?.Conflicts ?? [])[Number(v)]; return a ? { perms: !!a.hasperms, pin: !!a.loginpin } : null }, value).catch(() => null)
    if (stored && stored.perms && !stored.pin) return { noPin: true }
    await list.selectOption(value)
    say('opening the section')
    await page.waitForTimeout(1500)
    let gave = 0
    let signedIn = 0
    const trace = []
    for (let i = 0; i < 30; i++) {
      const s = await state()
      trace.push(`${i}:${s.path}${s.hash} pin=${s.pin ? (s.pinEmpty ? 'empty' : 'filled') : 'no'} tables=${s.tables} members=${s.members ? 'yes' : 'no'}${s.says ? ` says="${s.says}"` : ''}`)
      if (s.members || (section === 'group' && s.tables > 10 && !s.pin && i > 4)) {
        // The section is open; its events and the lists built from them arrive later, slowly for a big section.
        say('connected; waiting for its events to arrive')
        let last = -1, same = 0
        for (let w = 0; w < 36 && same < 3; w++) {
          await page.waitForTimeout(5000)
          const n = await page.evaluate(() => { const c = (v) => (v instanceof Map || v instanceof Set ? v.size : v && typeof v === 'object' ? Object.keys(v).length : 0); return typeof g_mapOutings === 'undefined' ? -1 : c(g_mapOutings) + c(window.g_mapLoginEmails) + c(window.g_setActiveYouthIDs) }).catch(() => -1)
          same = n === last && (n > 0 || w > 20) ? same + 1 : 0; last = n
        }
        return state()
      }
      // Only the site's own "Incorrect PIN" counts as a refusal.
      if (s.badPin) return { ...s, refused: true, trace }
      if (s.pin && s.pinEmpty) {
        if (gave >= 3) return { ...s, timedOut: true, stop: true, trace }
        await page.locator('#pin-validator').click(); await page.locator('#pin-validator').pressSequentially(pin, { delay: 80 }); gave++
        await page.waitForTimeout(800)
        const b = page.getByText('Connect', { exact: true }).first()
        if (await b.isVisible().catch(() => false)) await b.click().catch(() => {})
        else await page.locator('#pin-validator').press('Enter').catch(() => {})
        trace.push(`${i}: PIN typed (${gave})`); say('entering the security PIN')
      } else if (i === 0) await button.first().click().catch(() => {})
      else if (creds && signedIn < 2 && (await signIn.isVisible().catch(() => false))) {
        // The section's own page wants the full sign-in: give it there, then choose the login again if it lists them.
        signedIn++
        await page.locator('#input-email0').fill(creds.email)
        await page.locator('#input-password0 input').fill(creds.password)
        await page.locator('#login-remember0').check({ force: true, timeout: 3000 }).catch(() => {})
        await signIn.click()
        trace.push(`${i}: signed in on ${s.path}`)
        await page.waitForTimeout(8000)
        const again = page.locator('select').filter({ hasText: ACCOUNTS[section] }).first()
        if (await again.isVisible().catch(() => false)) {
          const v = await again.locator('option').filter({ hasText: ACCOUNTS[section] }).first().getAttribute('value')
          await again.selectOption(v); await page.waitForTimeout(1500)
          if (!(await page.locator('#pin-validator').isVisible().catch(() => false))) await page.getByText('Connect', { exact: true }).first().click().catch(() => {})
          trace.push(`${i}: chose the login again`)
        }
      }
      await page.waitForTimeout(5000)
    }
    trace.push('gave up after 150 s')
    return { ...(await state()), timedOut: true, trace }
  }

  async function exportTo(dir) {
    mkdirSync(`${dir}/files`, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700)
    const put = (name, text) => writeFileSync(`${dir}/${name}`, text, { mode: 0o600 })
    const tables = await page.evaluate(() => JSON.stringify(window.g_dbTables))
    put('tables.json', tables); say('badges and requirements read')
    const globals = await page.evaluate(() => {
      const plain = (v, depth = 0) => {
        if (depth > 12) return null
        if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [String(k), plain(x, depth + 1)]))
        if (v instanceof Set) return [...v].map((x) => plain(x, depth + 1))
        if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1))
        if (v && typeof v === 'object' && !(v instanceof Node) && v !== window) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, depth + 1)]))
        return typeof v === 'function' ? undefined : v
      }
      const result = {}
      for (const k of Object.keys(window)) {
        if (!k.startsWith('g_') || k === 'g_dbTables' || k === 'g_cachedData') continue
        try { const v = window[k]; if (v && typeof v === 'object') { const p = plain(v); const s = JSON.stringify(p); if (s && s.length > 200) result[k] = p } } catch {}
      }
      return JSON.stringify(result)
    })
    put('globals.json', globals)
    const data = await page.evaluate(async () => {
      const members = {}
      for (const id of Object.keys(g_dbTables.Members ?? {})) members[id] = getDecryptedMember(Number(id)) ?? getDecryptedMember(id)
      const emails = await new Promise((done) => myLoggedInAjax({ url: getServletEndPoint_proxy(), data: 'worksheet=Emails&timestamp=0', success: (d) => done(d.Emails), error: (q, s, e) => done({ error: `${s} ${e}` }) }))
      const files = []
      const outings = Object.values(typeof g_mapOutings === 'object' && g_mapOutings ? g_mapOutings : {}).flatMap((v) => (v && v.outingid ? [v] : Object.values(v ?? {})))
      for (const o of outings) for (const a of o.attachments ?? []) files.push({ from: 'event', outingid: o.outingid, att: a })
      for (const e of Array.isArray(emails) ? emails : []) for (const a of e.attachments ?? []) files.push({ from: 'email', messageid: e.messageid, att: a })
      return { members, emails, outings: outings.length, files: files.map((f) => ({ ...f, url: buildAttachmentURL(f.att) })) }
    })
    put('members-decrypted.json', JSON.stringify(data.members)); put('emails.json', JSON.stringify(data.emails))
    say(`${Object.keys(data.members).length} members and ${data.outings} events read; ${data.files.length} files to fetch`)
    const index = []; const seen = new Set(); let got = 0, failed = 0, bytes = 0
    for (const f of data.files) {
      const key = f.att.key ?? f.att.attachmentid ?? 'nokey'
      if (seen.has(key)) { index.push({ ...f, file: null, duplicateOf: key }); continue }
      seen.add(key)
      const name = `${key}-${String(f.att.name ?? 'file').replace(/[^\w.\- ]+/g, '_')}`.slice(0, 180)
      const res = await page.evaluate(async (url) => {
        const r = await fetch(url, { credentials: 'include', headers: { Authorization: encodeURIComponent(getAuthTokenKey()) } }).catch((e) => ({ ok: false, status: String(e) }))
        if (!r.ok) return { status: r.status }
        const b = new Uint8Array(await r.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768))
        return { status: r.status, b64: btoa(s), type: r.headers.get('content-type') }
      }, f.url).catch((e) => ({ status: String(e).slice(0, 80) }))
      if (res.b64) { const buf = Buffer.from(res.b64, 'base64'); writeFileSync(`${dir}/files/${name}`, buf, { mode: 0o600 }); bytes += buf.length; got++; index.push({ ...f, file: name, type: res.type, bytes: buf.length }) }
      else { failed++; index.push({ ...f, file: null, status: res.status }) }
      if ((got + failed) % 10 === 0) say(`files: ${got + failed} of ${data.files.length}`)
    }
    writeFileSync(`${dir}/files/index.json`, JSON.stringify(index, null, 1), { mode: 0o600 })
    return `${Object.keys(data.members).length} members, ${data.outings} events, ${Array.isArray(data.emails) ? data.emails.length : 0} emails, ${got} files saved (${failed} failed, ${(bytes / 1e6).toFixed(1)} MB), tables ${(tables.length / 1e6).toFixed(1)} MB, the rest ${(globals.length / 1e6).toFixed(1)} MB`
  }

  return {
    async copy(section, given, dir, tell) {
      pin = given.pin; creds = { email: given.email, password: given.password, terms: !!given.terms }; say = tell
      let s
      try { s = await connect(section) } catch (e) { s = { error: String(e).split('\n')[0].slice(0, 160) } }
      if (s.noPin) return { status: 'no-pin' }
      if (s.refused) return { status: 'pin' }
      if (s.error || s.timedOut || (!s.members && section !== 'group')) {
        const why = s.error ?? `no records loaded; page ${s.path ?? '?'}${s.hash ?? ''}, PIN box ${s.pin ? 'showing' : 'not showing'}`
        return { status: 'failed', why, stop: !!s.stop, trace: s.trace ?? [] }
      }
      try { return { status: 'copied', line: await exportTo(dir) } }
      catch (e) { return { status: 'failed', why: `connected, but reading failed: ${String(e).split('\n')[0].slice(0, 160)}`, stop: false, trace: [] } }
    },
    async close() { await Promise.race([context.close(), new Promise((r) => setTimeout(r, 15000))]) },
  }
}

/**
 * Development only (ST_IMPORT_COPY_FROM): "copies" from a folder already on this computer, slowly enough
 * to watch, so the page can be tried without signing in anywhere. A PIN of 0000 is refused, as a wrong one would be.
 */
export function folderCopier(from: string): Copier {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  return {
    async copy(section, given, dir, say) {
      say('signing in to ScoutsTracker'); await wait(700)
      if (given.pin === '0000') return { status: 'pin' }
      say('connected; waiting for its events to arrive'); await wait(900)
      try { await cp(`${from}/${section}`, dir, { recursive: true }) } catch { return { status: 'failed', why: 'no records loaded; this login has no such section', stop: false, trace: [] } }
      say('members and events read'); await wait(600)
      return { status: 'copied', line: 'copied from a folder on this computer' }
    },
    async close() {},
  }
}
