// An app left open keeps running the pages it loaded. Now and then, and whenever it comes back to the front,
// it asks the server which build is current; when that has changed, the next page opened is loaded afresh.
import { ref } from 'vue'

export const stale = ref(false)
/** The mark of the build this page is: made from the files it loaded, the way the server makes its own. */
async function own(): Promise<string> {
  const files = [...document.querySelectorAll('script[src], link[href]')].map((e) => e.getAttribute('src') ?? e.getAttribute('href') ?? '').filter((f) => f.startsWith('/assets/'))
  if (!files.length || !crypto.subtle) return ''
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([...new Set(files)].sort().join(',')))
  return [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12)
}
let mine: string | null = null
/** This copy has a sign-in in front of it to sign out of. */
export const canSignOut = ref(false)
let asked = 0
async function check() {
  if (stale.value || !navigator.onLine || Date.now() - asked < 60_000) return
  asked = Date.now()
  try {
    const res = await fetch('/api/version', { cache: 'no-store', credentials: 'same-origin' })
    if (!res.ok) return
    const { build, signOut } = (await res.json()) as { build: string; signOut?: boolean }
    canSignOut.value = !!signOut
    mine ??= await own()
    if (build && mine && build !== mine) stale.value = true
  } catch { /* no signal: ask again later */ }
}
export function watchVersion() {
  void check()
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void check() })
  setInterval(() => void check(), 10 * 60_000)
}
