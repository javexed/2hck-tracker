// A short confirmation that slides in at the bottom and goes away by itself: "Sent", "Saved", "Going: Sam".
import { reactive } from 'vue'

export const toasts = reactive<{ id: number; text: string }[]>([])
let next = 1
export function toast(text: string, ms = 5000) {
  const id = next++
  toasts.push({ id, text })
  setTimeout(() => { const i = toasts.findIndex((t) => t.id === id); if (i >= 0) toasts.splice(i, 1) }, ms)
}
