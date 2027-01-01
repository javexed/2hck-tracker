// Installing the tracker as an app, and the worker that makes that (and notifications, and the offline copy) possible.
import { ref } from 'vue'
import { pushOn, pushSupported, turnPushOff } from './push'

interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
const waiting = ref<InstallPrompt | null>(null)
/** The browser has offered to install the tracker (Android, desktop Chrome and Edge). */
export const canInstall = ref(false)
export const installed = ref(window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)
export const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const offline = ref(!navigator.onLine)

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); waiting.value = e as InstallPrompt; canInstall.value = true })
window.addEventListener('appinstalled', () => { installed.value = true; canInstall.value = false })
window.addEventListener('online', () => { offline.value = false })
window.addEventListener('offline', () => { offline.value = true })

export async function install() {
  const p = waiting.value
  if (!p) return false
  await p.prompt()
  const { outcome } = await p.userChoice
  waiting.value = null; canInstall.value = false
  return outcome === 'accepted'
}

/** Signing out: what was kept on this device for use without a connection goes first, then the sign-in itself. */
export async function signOut() {
  // This device stops getting the person's notifications, while the tracker still knows who is asking.
  try { if (pushSupported() && (await pushOn())) await turnPushOff() } catch { /* no notifications here */ }
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('tracker.') && k !== 'tracker.menuPinned') localStorage.removeItem(k) } catch { /* no storage */ }
  try { for (const k of await caches.keys()) if (k.startsWith('tracker-data')) await caches.delete(k); await (await caches.open('tracker-shell-v1')).delete('/__owner') } catch { /* nothing kept */ }
  location.href = '/cdn-cgi/access/logout'
}

// Not inside the studio's frame, which has its own address space.
if ('serviceWorker' in navigator && !location.pathname.startsWith('/studio')) void navigator.serviceWorker.register('/sw.js').catch(() => {})
