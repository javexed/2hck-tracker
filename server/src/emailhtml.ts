// The look of an email. Every email is written as plain text (and still sent as
// plain text too); this lays the same words out for mail programs that show HTML:
// the troop's name on top, the message, Yes / Maybe / No as buttons, and who sent it.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const linked = (s: string) => esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:#1f6f43">${u}</a>`)
const paragraphs = (s: string, style: string) => s.trim().split(/\n{2,}/).filter(Boolean).map((p) => `<p style="${style}">${linked(p).replace(/\n/g, '<br>')}</p>`).join('')
const ANSWERS = /\n*Are you coming\?\nYes: (\S+)\nMaybe: (\S+)\nNo: (\S+)/
// Going is green, maybe amber, not going red: the same colours as on the site.
const button = (label: string, href: string, colour: string) =>
  `<td style="padding:0 8px 8px 0"><a href="${esc(href)}" style="display:inline-block;padding:11px 22px;border-radius:8px;font-weight:600;text-decoration:none;border:2px solid ${colour};background:${colour};color:#ffffff">${label}</a></td>`

export function emailHtml(text: string, troop: string): string {
  const [main = '', ...rest] = text.split('\n\n—\n')
  const footer = rest.join('\n\n—\n')
  const links = ANSWERS.exec(main)
  const body = links ? main.replace(ANSWERS, '') : main
  const answers = links
    ? `<p style="margin:22px 0 10px;font-weight:600;font-size:17px">Are you coming?</p><table role="presentation" cellpadding="0" cellspacing="0"><tr>${button('Yes', links[1]!, '#1f7a3d')}${button('Maybe', links[2]!, '#9a5b00')}${button('No', links[3]!, '#b42318')}</tr></table>`
    : ''
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f2">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f2"><tr><td align="center" style="padding:18px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1b1f1c;font-size:16px;line-height:1.5">
<tr><td style="background:#1f6f43;color:#ffffff;padding:14px 22px;font-weight:700;font-size:18px">${esc(troop || 'Scouts')}</td></tr>
<tr><td style="padding:22px">${paragraphs(body, 'margin:0 0 14px')}${answers}</td></tr>
${footer ? `<tr><td style="padding:14px 22px;border-top:1px solid #e3e6e1;color:#5d655f;font-size:13px">${paragraphs(footer, 'margin:0 0 6px')}</td></tr>` : ''}
</table></td></tr></table></body></html>`
}
