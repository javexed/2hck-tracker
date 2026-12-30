// The tracker's service worker: lets it be installed as an app, shows phone notifications, and keeps a
// copy for use without a connection. The offline copy holds the pages and a short list of things to
// read (home, the calendar and events, the roster's names, small groups, badges and progress).
// Health, contact and other private details are never in that list, so they are never kept on the device.
const SHELL = 'tracker-shell-v1'
const DATA = 'tracker-data-v1'
const OFFLINE = [
  /^\/api\/me$/, /^\/api\/home$/, /^\/api\/logo$/,
  /^\/api\/events$/, /^\/api\/events\/\d+$/, /^\/api\/events\/\d+\/(door|shifts)$/, /^\/api\/roll\/now$/,
  /^\/api\/members$/, /^\/api\/patrols$/,
  /^\/api\/badges$/, /^\/api\/badges\/[^/]+$/, /^\/api\/badges\/[^/]+\/image$/,
  /^\/api\/members\/\d+\/progress$/, /^\/api\/members\/\d+\/badges\/[^/]+$/,
]

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== SHELL && k !== DATA) await caches.delete(k)
  await self.clients.claim()
})()))

// The copy belongs to one sign-in: when someone else signs in on this device, it starts again.
async function sameOwner(res) {
  try {
    const { email } = await res.clone().json()
    const cache = await caches.open(SHELL)
    const was = await (await cache.match('/__owner'))?.text()
    if (was && was !== email) await caches.delete(DATA)
    if (was !== email) await cache.put('/__owner', new Response(email))
  } catch { /* not what was expected: nothing kept */ }
}

async function data(req, url) {
  // What is asked for depends on the section in view.
  const key = `${url.pathname}${url.search}${url.search ? '&' : '?'}__section=${req.headers.get('x-section') ?? ''}`
  try {
    const res = await fetch(req.url, { headers: req.headers, credentials: 'same-origin', redirect: 'manual' })
    // The sign-in has run out: that is not "offline", and the saved copy is not shown in its place.
    if (res.type === 'opaqueredirect') return Response.error()
    if (res.ok) {
      if (url.pathname === '/api/me') await sameOwner(res)
      await (await caches.open(DATA)).put(key, res.clone())
    }
    return res
  } catch {
    return (await (await caches.open(DATA)).match(key)) ?? Response.error()
  }
}

async function page(req) {
  try {
    const res = await fetch(req)
    // Only the page itself is kept as the page: never a file that was opened or downloaded.
    if (res.ok && res.type === 'basic' && (res.headers.get('content-type') ?? '').includes('text/html')) await (await caches.open(SHELL)).put('/', res.clone())
    return res
  } catch {
    return (await (await caches.open(SHELL)).match('/')) ?? Response.error()
  }
}

async function kept(req) {
  const cache = await caches.open(SHELL)
  const have = await cache.match(req)
  if (have) return have
  const res = await fetch(req)
  if (res.ok && res.type === 'basic') await cache.put(req, res.clone())
  return res
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/studio') || url.pathname.startsWith('/cdn-cgi')) return
  // A link straight to a file under /api/ (a calendar file, a document) is left to the browser.
  if (req.mode === 'navigate') { if (!url.pathname.startsWith('/api/')) e.respondWith(page(req)); return }
  if (url.pathname.startsWith('/api/')) {
    // Never as a stand-in, and only what is on the list.
    if (!req.headers.get('x-view-as') && OFFLINE.some((p) => p.test(url.pathname))) e.respondWith(data(req, url))
    return
  }
  if (url.pathname.startsWith('/assets/') || /\.(png|webp|webmanifest)$/.test(url.pathname)) e.respondWith(kept(req))
})

self.addEventListener('push', (e) => {
  let note = { title: 'Tracker', body: '', url: '/' }
  try { note = { ...note, ...e.data.json() } } catch { /* a push with nothing readable still shows */ }
  e.waitUntil(self.registration.showNotification(note.title, { body: note.body, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: note.url } }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = e.notification.data?.url || '/'
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of open) if ('focus' in c) { await c.focus(); if ('navigate' in c) await c.navigate(url).catch(() => {}); return }
    await self.clients.openWindow(url)
  })())
})
