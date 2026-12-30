// A file the server made, handed to the browser to save. Browsers save quietly, some into a
// folder without a word, so the page also says it was saved and offers to open it in a tab.
import { ref } from 'vue'
import { toast } from './toast'

/** The file last saved from this page: its name, and an address that opens it in a tab. */
export const lastFile = ref<{ name: string; url: string } | null>(null)

/** `open` is the server's own address for the file, which a new tab can show. */
export function saveFile(blob: Blob, name: string, open: string) {
  const url = URL.createObjectURL(blob)
  // Some browsers only follow a link that is part of the page.
  const a = Object.assign(document.createElement('a'), { href: url, download: name, style: 'display:none' })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  lastFile.value = { name, url: open }
  toast(`Saved to your downloads: ${name}`, 8000)
}
/** Leaving the page lets the file go. */
export function forgetFile() {
  lastFile.value = null
}

/** The same, for a file that is only saved (nothing to open in a tab). */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: name, style: 'display:none' })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  toast(`Saved to your downloads: ${name}`, 8000)
}
