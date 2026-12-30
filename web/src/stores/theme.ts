// Light, dark, or whatever the device uses; kept on this device only.
import { ref, watch } from 'vue'

export type Theme = 'system' | 'light' | 'dark'
const KEY = 'theme'
const saved = localStorage.getItem(KEY)
export const theme = ref<Theme>(saved === 'light' || saved === 'dark' ? saved : 'system')

function apply(t: Theme) {
  // style.css has the colours for both; no attribute means "as the device says".
  if (t === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = t
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t === 'system' ? 'light dark' : t)
}
apply(theme.value)
watch(theme, (t) => {
  if (t === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, t)
  apply(t)
})
