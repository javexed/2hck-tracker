// The public demo's front door. A visitor gets one of a few seats; each seat is a container of its own, started
// when someone sits down and thrown away (with everything typed into it) once it has been quiet for a while.
// Nothing here reaches a real tracker: the containers have no way out to the internet.
import { DurableObject } from 'cloudflare:workers'

const SEATS = 10
const PORT = 3000
/** A seat is free again, and its container gone, after this long with no request. */
const QUIET_MS = 10 * 60 * 1000
const COOKIE = 'demo_visitor'
const START = '/demo-start'
const LEAVE = '/demo-leave'

/** The cookie is the visitor's number and a mark only this Worker can make, so a seat cannot be had by making one up. */
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
async function mark(env, id) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SEAT_KEY || 'no SEAT_KEY set'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(id))).slice(0, 32)
}
async function visitorOf(env, cookies) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f-]{36})\\.([0-9a-f]{32})(?:;|$)`).exec(cookies)
  return m && (await mark(env, m[1])) === m[2] ? m[1] : null
}
/** Cloudflare Turnstile says whether a person pressed the button. Asked only where its keys are set. */
async function person(env, request) {
  if (!env.TURNSTILE_SECRET) return true
  const form = await request.formData().catch(() => null)
  const response = form?.get('cf-turnstile-response')
  if (typeof response !== 'string' || !response) return false
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response, remoteip: request.headers.get('cf-connecting-ip') ?? '' })
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body }).catch(() => null)
  return !!r && r.ok && (await r.json().catch(() => ({}))).success === true
}
const welcome = (env, again = '') => page('Try the tracker', 'A demo with a made-up Scout group. Look around as a Scouter, a parent or a youth. Nothing you type is kept: your copy is thrown away after ten quiet minutes.', 0, 200,
  (again ? `<p><strong>${again}</strong></p>` : '') + `<form method="post" action="${START}">` +
  (env.TURNSTILE_SITEKEY ? `<div class="cf-turnstile" data-sitekey="${env.TURNSTILE_SITEKEY}" style="margin:0 0 1rem"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>` : '') +
  `<button type="submit">Start the demo</button></form>`)

const page = (title, line, again, status, more = '') => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${again ? `<meta http-equiv="refresh" content="${again}">` : ''}<title>${title}</title>` +
  `<style>body{font:17px/1.5 system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f7f8;color:#1a1a1a}main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.4rem}p{color:#555}button{font:inherit;font-weight:600;padding:.7rem 1.4rem;border:0;border-radius:8px;background:#1a1a1a;color:#fff;cursor:pointer}@media(prefers-color-scheme:dark){body{background:#151718;color:#eee}p{color:#aaa}button{background:#eee;color:#111}}</style>` +
  `</head><body><main><h1>${title}</h1><p>${line}</p>${more}</main></body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...(again ? { 'retry-after': String(again) } : {}) } })

/** Who sits where. One of these for the whole demo. */
export class Seats extends DurableObject {
  /** The visitor's seat, or -1 when all are taken. fresh: the seat was someone else's, or nobody's, until now. */
  async sit(visitor) {
    const now = Date.now()
    const seats = (await this.ctx.storage.get('seats')) ?? []
    let seat = seats.findIndex((s) => s && s.visitor === visitor && now - s.seen < QUIET_MS)
    let fresh = false
    if (seat < 0) {
      for (let i = 0; i < SEATS && seat < 0; i++) if (!seats[i] || now - seats[i].seen >= QUIET_MS) seat = i
      if (seat < 0) return { seat: -1, fresh: false }
      fresh = true
    }
    // Written at most twice a minute for a visitor who stays: every request comes through here.
    if (fresh || now - seats[seat].seen > 30_000) {
      seats[seat] = { visitor, seen: now }
      await this.ctx.storage.put('seats', seats)
    }
    return { seat, fresh }
  }

  /** The visitor gives their seat back. */
  async leave(visitor) {
    const seats = (await this.ctx.storage.get('seats')) ?? []
    const seat = seats.findIndex((s) => s && s.visitor === visitor)
    if (seat < 0) return
    seats[seat] = null
    await this.ctx.storage.put('seats', seats)
  }
}

/** One seat's container. */
export class DemoContainer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    if (ctx.container?.running) {
      ctx.blockConcurrencyWhile(() => ctx.container.setInactivityTimeout(QUIET_MS))
      this.watch()
    }
  }

  watch() {
    this.ctx.waitUntil(this.ctx.container.monitor().then(() => console.log('container stopped'), (e) => console.log('container stopped:', String(e))))
  }

  async ready() {
    const port = this.ctx.container.getTcpPort(PORT)
    try {
      const r = await port.fetch('http://container/api/health', { signal: AbortSignal.timeout(1000) })
      await r.body?.cancel()
      return r.ok
    } catch {
      return false
    }
  }

  async fetch(request) {
    const container = this.ctx.container
    const headers = new Headers(request.headers)
    // A seat handed to someone new starts from nothing, whatever the last visitor left.
    if (headers.get('x-demo-fresh') === '1' && container.running) {
      await container.destroy()
      this.up = false
    }
    headers.delete('x-demo-fresh')
    if (!container.running) {
      this.up = false
      // The tracker is told its own address: it turns away changes that do not come from its own pages.
      container.start({ image: container.images.base, instance: 'basic', enableInternet: false, env: { PUBLIC_URL: new URL(request.url).origin } })
      this.watch()
      await container.setInactivityTimeout(QUIET_MS)
    }
    if (!this.up) {
      // A page is told to wait and look again; anything else waits here until the tracker answers.
      const wantsPage = request.method === 'GET' && (headers.get('accept') ?? '').includes('text/html')
      for (let i = 0; i < (wantsPage ? 5 : 150) && !this.up; i++) {
        this.up = await this.ready()
        if (!this.up) await scheduler.wait(200)
      }
      if (!this.up) return wantsPage ? page('Starting the demo', 'A made-up Scout group is being set up for you. This takes a few seconds.', 2, 503) : new Response('The demo is still starting.', { status: 503, headers: { 'retry-after': '3' } })
    }
    const url = new URL(request.url)
    headers.set('x-forwarded-host', url.host)
    headers.set('x-forwarded-proto', 'https')
    url.protocol = 'http:'
    url.host = 'container'
    headers.delete('host')
    try {
      return await container.getTcpPort(PORT).fetch(new Request(url, { method: request.method, headers, body: request.body, redirect: 'manual' }))
    } catch (e) {
      this.up = false
      return page('Starting the demo', 'The demo stopped and is starting again.', 3, 503)
    }
  }
}

export default {
  async fetch(request, env) {
    const cookies = request.headers.get('cookie') ?? ''
    const visitor = await visitorOf(env, cookies)
    const url = new URL(request.url)
    // A seat is taken by pressing the button, not by arriving: crawlers and link previews arrive, and would fill every seat.
    if (url.pathname === START && request.method === 'POST') {
      if (request.headers.get('sec-fetch-site') === 'cross-site') return new Response('not from here', { status: 403 })
      if (!(await person(env, request))) return welcome(env, 'That did not go through. Please try again.')
      const id = visitor ?? crypto.randomUUID()
      return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': `${COOKIE}=${id}.${await mark(env, id)}; Path=/; Max-Age=86400; HttpOnly; Secure; SameSite=Lax`, 'cache-control': 'no-store' } })
    }
    if (url.pathname === LEAVE && request.method === 'POST') {
      if (visitor) await env.SEATS.getByName('all').leave(visitor)
      return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`, 'cache-control': 'no-store' } })
    }
    if (!visitor) {
      if (url.pathname.startsWith('/api/')) return new Response(JSON.stringify({ error: 'The demo has not been started.' }), { status: 401, headers: { 'content-type': 'application/json' } })
      return welcome(env)
    }
    const { seat, fresh } = await env.SEATS.getByName('all').sit(visitor)
    if (seat < 0) return page('The demo is full', 'Every seat is taken just now. This page looks again every half minute.', 30, 503)
    const forwarded = new Request(request, { redirect: 'manual' })
    const headers = new Headers(forwarded.headers)
    headers.delete('x-demo-fresh')
    if (fresh) headers.set('x-demo-fresh', '1')
    const response = await env.DEMO.getByName(`seat-${seat}`).fetch(new Request(forwarded, { headers }))
    // Search engines are asked to leave it alone.
    const out = new Response(response.body, response)
    out.headers.set('x-robots-tag', 'noindex, nofollow')
    return out
  },
}
