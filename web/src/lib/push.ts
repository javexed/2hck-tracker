// Notifications on this phone or browser.
import { api } from '../api'

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const bytes = (b64url: string) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const device = () => {
  const ua = navigator.userAgent
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Browser'
}
async function registration() {
  return Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('The tracker is not ready for notifications yet. Reload the page and try again.')), 8000))])
}
/** Whether this device has notifications switched on. */
export async function pushOn(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  return !!(await (await registration()).pushManager.getSubscription().catch(() => null))
}
export async function turnPushOn(key: string) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for the tracker on this device. Allow them in the browser or phone settings, then try again.')
  const reg = await registration()
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }))
  const j = sub.toJSON()
  return api.pushSubscribe({ endpoint: j.endpoint!, keys: { p256dh: j.keys!.p256dh!, auth: j.keys!.auth! }, device: device() })
}
export async function turnPushOff() {
  const sub = await (await registration()).pushManager.getSubscription()
  if (!sub) return api.push()
  await sub.unsubscribe()
  return api.pushRemove(sub.endpoint)
}
