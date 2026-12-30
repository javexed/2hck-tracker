// The catalogue's light markup (from ScoutsTracker, wiki-like) as safe HTML:
// everything is escaped first, then only these become tags:
//   **bold**  //italic//  [[https://… | text]]  lines starting with * (a list)
// ScoutsTracker's own HTML (live-count spans) is dropped.
import { withoutTags } from 'shared'

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function inline(line: string) {
  let s = escape(line)
  s = s.replace(/\[\[\s*(https?:\/\/[^\]|\s]+)\s*(?:\|\s*([^\]]*?))?\s*\]\]/g, (_m, url: string, text?: string) =>
    `<a href="${url}" target="_blank" rel="noopener noreferrer">${text || url}</a>`)
  s = s.replace(/\[\[([^\]|]*\|)?\s*([^\]]*?)\s*\]\]/g, '$2') // links inside ScoutsTracker: keep the words
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^:])\/\/(.+?)(?<!:)\/\//g, '$1<em>$2</em>')
  return s
}

// Rich text typed in ScoutsTracker's editor (event descriptions, application
// forms) is HTML. Only its structure is kept: these tags, with no attributes
// (a link keeps a web or mail address); every other tag goes, its words stay.
const KEEP = new Set(['p', 'br', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 'h3', 'h4', 'a', 'table', 'thead', 'tbody', 'tr', 'td', 'th'])
const RENAME: Record<string, string> = { h1: 'h3', h2: 'h3', h5: 'h4', h6: 'h4', div: 'p' }
const BLOCKS = new Set(['p', 'ul', 'ol', 'h3', 'h4', 'table'])
const text = (s: string) => s.replace(/&(?!(?:#\d{1,6}|#x[0-9a-f]{1,5}|[a-z]{2,10});)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function richText(html: string): string {
  const out: string[] = []
  const open: string[] = []
  const close = (tag: string) => {
    if (!open.includes(tag)) return
    while (open.length) {
      const t = open.pop()!
      out.push(`</${t}>`)
      if (t === tag) break
    }
  }
  // Taken out again until nothing is left to take: what is cut can leave the same thing behind.
  let source = html
  for (;;) { const next = source.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, ''); if (next === source) break; source = next }
  const tags = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g
  let at = 0
  for (let m = tags.exec(source); m; m = tags.exec(source)) {
    out.push(text(source.slice(at, m.index)))
    at = m.index + m[0].length
    const name = m[2]!.toLowerCase()
    const tag = RENAME[name] ?? name
    if (!KEEP.has(tag)) continue
    if (m[1]) close(tag)
    else if (tag === 'br') out.push('<br>')
    else {
      // A paragraph cannot hold another block: end it first.
      if (BLOCKS.has(tag) && open.includes('p') && !open.includes('li') && !open.includes('td') && !open.includes('th')) close('p')
      if (tag === 'a') {
        const href = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[3] ?? '')
        const url = (href?.[1] ?? href?.[2] ?? '').trim()
        if (!/^(https?:\/\/|mailto:)[^\s<>"']+$/i.test(url)) continue
        out.push(`<a href="${text(url)}" target="_blank" rel="noopener noreferrer">`)
      } else out.push(`<${tag}>`)
      open.push(tag)
    }
  }
  out.push(text(source.slice(at)))
  while (open.length) out.push(`</${open.pop()}>`)
  // Empty paragraphs and items were spacing in the editor.
  return out.join('').replace(/<(p|li|h3|h4)>(?:\s|&nbsp;|<br>)*<\/\1>/g, '').trim()
}

export function markup(text: string): string {
  if (/<\/?(p|div|br|ul|ol|li|table|h[1-6])\b[^>]*>/i.test(text)) return richText(text)
  const lines = withoutTags(text).replace(/\(\s*\)/g, '').split('\n')
  const out: string[] = []
  let list = false
  for (const raw of lines) {
    const line = raw.trimEnd()
    const item = /^\s*\*+\s+(.*)$/.exec(line)
    if (item) {
      if (!list) out.push('<ul>')
      list = true
      out.push(`<li>${inline(item[1]!)}</li>`)
      continue
    }
    if (list) out.push('</ul>')
    list = false
    out.push(line.trim() ? `<p>${inline(line.trim())}</p>` : '')
  }
  if (list) out.push('</ul>')
  return out.filter(Boolean).join('')
}
