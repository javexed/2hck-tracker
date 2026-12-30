// The studio: the tracker in a frame with a chat beside it (served under
// /studio/ on the tracker's own address, so the frame needs no second sign-in), where the people
// let in ask for changes. A separate system: it has no access to the
// tracker's database or its keys. It only keeps the requests. A builder on
// the home network fetches them (the studio never reaches in), builds each on
// a preview copy, and publishes when someone here asks.
//
// Two listeners: PORT for people (behind Cloudflare Access, checked here on
// every request) and BUILDER_PORT for the builder, which is never routed
// through the tunnel.
import { createServer } from 'node:http'
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { webcrypto as crypto } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const env = process.env
const need = (k) => env[k] || (console.error(`${k} is not set`), process.exit(1))
const DEV_EMAIL = env.NODE_ENV === 'production' ? '' : env.DEV_EMAIL || ''
const TEAM = DEV_EMAIL ? '' : need('ACCESS_TEAM_DOMAIN')
// Reached under /studio/ on the tracker's own address and on the preview's: the sign-in is that site's, so either audience is right.
const AUDS = DEV_EMAIL ? [] : need('STUDIO_ACCESS_AUDS').split(',').map((a) => a.trim()).filter(Boolean)
// On the real tracker's address the studio is only for those who administer it and those with the "studio" tick: the tracker itself is asked.
// The preview's own sign-in list is short and stays the gate there.
const LIVE_AUD = DEV_EMAIL ? '' : need('STUDIO_LIVE_AUD')
// STUDIO_ON_LIVE=on: the Studio also opens under the real tracker's own address. Off unless chosen: it is then reached
// from the preview copy only.
const ON_LIVE = env.STUDIO_ON_LIVE === 'on'
const ASK_TRACKER = DEV_EMAIL ? '' : need('TRACKER_INSIDE_URL')
const TRACKER_URL = need('TRACKER_URL')
const PREVIEW_URL = need('PREVIEW_URL')
const DATA = env.DATA_FILE || '/data/studio.json'
const HERE = dirname(fileURLToPath(import.meta.url))

// ---- the requests, kept in one file ----
let state = { next: 1, requests: [] }
try { state = JSON.parse(await readFile(DATA, 'utf8')) } catch { await mkdir(dirname(DATA), { recursive: true }) }
let writing = Promise.resolve()
const save = () => (writing = writing.then(async () => { await writeFile(`${DATA}.tmp`, JSON.stringify(state)); await rename(`${DATA}.tmp`, DATA) }))
const now = () => new Date().toISOString()
/** waiting: for the builder. building. preview: built, on the preview copy. failed. publishing: asked for. published. dropped. */
const OPEN = ['waiting', 'building', 'preview', 'failed', 'publishing']
const shown = (r) => ({ id: r.id, by: r.by, page: r.page, status: r.status, direct: !!r.direct, messages: r.messages, createdAt: r.createdAt, updatedAt: r.updatedAt })

// ---- who is asking: Cloudflare Access's signed token ----
let keys = { at: 0, byKid: new Map() }
async function keyFor(kid) {
  if (!keys.byKid.has(kid) && Date.now() - keys.at > 60_000) {
    const jwks = await (await fetch(`https://${TEAM}/cdn-cgi/access/certs`)).json()
    const byKid = new Map()
    for (const k of jwks.keys) byKid.set(k.kid, await crypto.subtle.importKey('jwk', k, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']))
    keys = { at: Date.now(), byKid }
  }
  return keys.byKid.get(kid)
}
const b64 = (s) => Buffer.from(s, 'base64url')
const allowed = new Map()
/** true, false, or null when the tracker could not be asked. */
async function administers(email, token) {
  const had = allowed.get(email)
  if (had && Date.now() - had.at < 60_000) return had.ok
  try {
    const r = await fetch(`${ASK_TRACKER}/api/me`, { headers: { 'cf-access-jwt-assertion': token }, signal: AbortSignal.timeout(5000) })
    if (r.status >= 500) return null
    const me = r.ok ? await r.json() : null
    const ok = !!me && Array.isArray(me.permissions) && (me.permissions.includes('administer') || me.permissions.includes('studio'))
    allowed.set(email, { at: Date.now(), ok })
    return ok
  } catch { return null }
}
/** The person's address; or 'no' for someone signed in who may not use the studio, 'later' when that could not be checked. */
async function whoIs(req) {
  if (DEV_EMAIL) return DEV_EMAIL
  const token = req.headers['cf-access-jwt-assertion']
  if (typeof token !== 'string') return null
  try {
    const [h, p, sig] = token.split('.')
    const header = JSON.parse(b64(h)), claims = JSON.parse(b64(p))
    if (header.alg !== 'RS256') return null
    const key = await keyFor(header.kid)
    if (!key || !(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(sig), Buffer.from(`${h}.${p}`)))) return null
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (claims.iss !== `https://${TEAM}` || !aud.some((a) => AUDS.includes(a)) || !(claims.exp > Date.now() / 1000)) return null
    const email = typeof claims.email === 'string' && claims.email ? claims.email.toLowerCase() : null
    if (!email || !aud.includes(LIVE_AUD)) return email
    if (!ON_LIVE) return 'no'
    const ok = await administers(email, token)
    return ok ? email : ok === false ? 'no' : 'later'
  } catch { return null }
}

// ---- plumbing ----
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(type === 'application/json' ? JSON.stringify(body) : body) }
async function bodyOf(req) {
  let raw = ''
  for await (const chunk of req) { raw += chunk; if (raw.length > 30_000_000) throw new Error('too large') }
  return raw ? JSON.parse(raw) : {}
}
// Pictures people attach (screenshots): kept beside the requests, only real images, never served to anyone not signed in.
const IMAGES = join(dirname(DATA), 'images')
const KINDS = [['png', 'image/png', [0x89, 0x50, 0x4e, 0x47]], ['jpg', 'image/jpeg', [0xff, 0xd8, 0xff]], ['gif', 'image/gif', [0x47, 0x49, 0x46, 0x38]], ['webp', 'image/webp', [0x52, 0x49, 0x46, 0x46]]]
async function keepImages(list) {
  if (!Array.isArray(list)) return []
  const names = []
  for (const data of list.slice(0, 4)) {
    if (typeof data !== 'string') continue
    const bytes = Buffer.from(data.replace(/^data:[^,]*,/, ''), 'base64')
    const kind = KINDS.find(([, , magic]) => magic.every((b, i) => bytes[i] === b))
    if (!kind || bytes.length > 6_000_000) throw new Error('picture')
    await mkdir(IMAGES, { recursive: true })
    const name = `${randomBytes(12).toString('hex')}.${kind[0]}`
    await writeFile(join(IMAGES, name), bytes)
    names.push(name)
  }
  return names
}
async function sendImage(res, name) {
  const kind = /^[0-9a-f]{24}\.(png|jpg|gif|webp)$/.test(name) && KINDS.find(([ext]) => name.endsWith(`.${ext}`))
  try { const bytes = await readFile(join(IMAGES, kind ? name : '/')); res.writeHead(200, { 'content-type': kind[1], 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' }); res.end(bytes) } catch { send(res, 404, { error: 'not found' }) }
}
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const find = (id) => state.requests.find((r) => r.id === Number(id))

// ---- for people ----
const page = async () => (await readFile(join(HERE, 'index.html'), 'utf8')).replace('__CONFIG__', JSON.stringify({ tracker: TRACKER_URL, preview: PREVIEW_URL }).replace(/</g, '\\u003c'))
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/health') return send(res, 200, { ok: true })
    if (url.pathname === '/studio') { res.writeHead(302, { location: '/studio/' }); return res.end() }
    if (!url.pathname.startsWith('/studio/')) return send(res, 404, { error: 'not found' })
    url.pathname = url.pathname.slice('/studio'.length)
    const who = await whoIs(req)
    if (!who) return send(res, 401, { error: 'not signed in' })
    if (who === 'no' || who === 'later') {
      const why = who === 'no' ? 'The studio is for the people who administer or test the tracker.' : 'The studio could not check your access just now. Try again in a minute.'
      if (req.method === 'GET' && url.pathname === '/') return send(res, who === 'no' ? 403 : 503, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Studio</title><body style="font: 16px system-ui, sans-serif; margin: 3rem auto; max-width: 30rem; padding: 0 1rem"><p>${why}</p><p><a href="/">Back to the tracker</a></p>`, 'text/html; charset=utf-8')
      return send(res, who === 'no' ? 403 : 503, { error: why })
    }
    // Changes only from the studio's own page: no other site can post here with someone's sign-in.
    if (req.method !== 'GET' && req.headers['x-studio'] !== '1') return send(res, 403, { error: 'not allowed' })
    const m = /^\/api\/requests\/(\d+)\/(messages|publish|drop)$/.exec(url.pathname)

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; frame-src 'self'; frame-ancestors 'none'` })
      return res.end(await page())
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/images/')) return sendImage(res, url.pathname.slice('/api/images/'.length))
    if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, { me: who, requests: state.requests.filter((r) => r.status !== 'dropped').slice(-60).map(shown), unpublished: state.requests.filter((r) => r.status === 'preview').length })
    if (req.method === 'POST' && url.pathname === '/api/requests') {
      const b = await bodyOf(req)
      const said = text(b.text, 4000)
      if (!said) return send(res, 400, { error: 'Say what should change.' })
      const images = await keepImages(b.images)
      // Asked while looking at the real tracker: it goes there as soon as it is built and passes its tests.
      const r = { id: state.next++, by: who, page: text(b.page, 300), direct: b.direct === true, status: 'waiting', messages: [{ from: 'person', by: who, text: said, images, at: now() }], createdAt: now(), updatedAt: now() }
      state.requests.push(r)
      await save()
      return send(res, 201, shown(r))
    }
    if (req.method === 'POST' && m) {
      const r = find(m[1])
      if (!r || r.status === 'dropped') return send(res, 404, { error: 'no such request' })
      if (m[2] === 'messages') {
        const b = await bodyOf(req)
        const said = text(b.text, 4000)
        if (!said) return send(res, 400, { error: 'Say what should change.' })
        if (r.status === 'published') return send(res, 409, { error: 'That one is published. Start a new request.' })
        r.messages.push({ from: 'person', by: who, text: said, images: await keepImages(b.images), at: now() })
        if (typeof b.direct === 'boolean') r.direct = b.direct
        if (r.status !== 'building' && r.status !== 'publishing') r.status = 'waiting'
      } else if (m[2] === 'publish') {
        // Publishing sends everything on the preview copy to the real tracker.
        if (r.status !== 'preview') return send(res, 409, { error: 'Only something built on the preview can be published.' })
        for (const x of state.requests) if (x.status === 'preview') { x.status = 'publishing'; x.publishBy = who; x.updatedAt = now() }
      } else {
        if (r.status === 'building' || r.status === 'publishing') return send(res, 409, { error: 'It is being worked on. Try again in a moment.' })
        if (r.status === 'published') return send(res, 409, { error: 'That one is already published.' })
        r.wasBuilt = r.status === 'preview'
        r.status = 'dropped'
        r.droppedBy = who
      }
      r.updatedAt = now()
      await save()
      return send(res, 200, shown(r))
    }
    return send(res, 404, { error: 'not found' })
  } catch (e) {
    if (e.message === 'picture') return send(res, 400, { error: 'Pictures must be PNG, JPEG, GIF or WebP, up to 6 MB each.' })
    console.error(e)
    return send(res, 400, { error: 'bad request' })
  }
}).listen(Number(env.PORT || 3100), '0.0.0.0')

// ---- for the builder (never routed through the tunnel) ----
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x')
    if (req.headers.authorization !== `Bearer ${need('BUILDER_TOKEN')}`) return send(res, 401, { error: 'no' })
    // Everything the builder has to act on, oldest first; "dropped" ones that were built need the preview rebuilt without them.
    if (req.method === 'GET' && url.pathname === '/work') return send(res, 200, { requests: state.requests.filter((r) => OPEN.includes(r.status) || (r.status === 'dropped' && r.wasBuilt)) })
    if (req.method === 'GET' && url.pathname.startsWith('/images/')) return sendImage(res, url.pathname.slice('/images/'.length))
    const m = /^\/requests\/(\d+)$/.exec(url.pathname)
    if (req.method === 'POST' && m) {
      const r = find(m[1])
      if (!r) return send(res, 404, { error: 'no such request' })
      const b = await bodyOf(req)
      // A person may have written again while it was being built: then it waits again, whatever the builder says.
      const wroteSince = typeof b.seen === 'number' && r.messages.filter((x) => x.from === 'person').length > b.seen
      if (typeof b.status === 'string') r.status = wroteSince && b.status !== 'building' ? 'waiting' : b.status
      if (typeof b.reply === 'string' && b.reply.trim()) r.messages.push({ from: 'builder', by: 'builder', text: b.reply.trim().slice(0, 8000), at: now() })
      for (const k of ['session', 'commit', 'wasBuilt']) if (k in b) r[k] = b[k]
      // Built for the real tracker: published at once, with whatever else is on the preview, as the Publish button does.
      if (r.direct && r.status === 'preview' && b.status === 'preview') for (const x of state.requests) if (x.status === 'preview') { x.status = 'publishing'; x.publishBy = r.by; x.updatedAt = now() }
      r.updatedAt = now()
      await save()
      return send(res, 200, r)
    }
    return send(res, 404, { error: 'not found' })
  } catch (e) {
    console.error(e)
    return send(res, 400, { error: 'bad request' })
  }
}).listen(Number(env.BUILDER_PORT || 3101), '0.0.0.0')
console.log('studio listening')
