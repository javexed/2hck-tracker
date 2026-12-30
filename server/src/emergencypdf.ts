// The emergency response plan for an outing, as a PDF, after the group's own plans: a page to
// act from, then the plan in full (contacts, first aid, procedures, evacuation, hospital,
// risks), then, on the leaders' copy only, everyone going with family contacts and health.
import { drawMap, type PlanMap, type Route } from './planmap.js'
import PDFDocument from 'pdfkit'
import type { EmergencyList, EventRisk } from 'shared'

export interface Plan {
  troop: string
  logo: Buffer | null
  numbers: string
  printedBy: string
  when: string
  firstAiders: string
  hospital: string
  meetingPoint: string
  list: EmergencyList
  /** Without the contact list and health details: the copy that goes for approval. */
  planOnly?: boolean
  going?: { youth: number; adults: number }
  /** The troop's standing words. */
  contacts?: string
  procedures?: string
  communications?: string
  kits?: string
  /** This outing's own. */
  map?: PlanMap | null
  route?: Route | null
  inChargePhone?: string
  evacuation?: string
  emergencyDriver?: string
  equipment?: string
  risks?: EventRisk[]
  /** The Scouters going, with what they hold. */
  scouters?: { name: string; training: string; firstAid: string; expired: boolean }[]
}
const RED = '#b42318', INK = '#111111', QUIET = '#555555', LINE = '#bbbbbb'
// "None" written in the allergies box is not an allergy to flag.
const real = (list: string[]) => list.some((x) => !/^\s*(none|no|nil|n\/?a|nka|nkda|-+)\.?\s*$/i.test(x.replace(/^[^:]*:\s*/, '')))
type Cell = string | { text: string; bold?: boolean; red?: boolean; under?: string }

export function emergencyPdf(p: Plan): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER', margins: { top: 112, bottom: 56, left: 44, right: 44 }, bufferPages: true, info: { Title: `Emergency response plan: ${p.list.event.title}`, Author: p.troop } })
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  const done = new Promise<Buffer>((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject) })
  const left = 44, width = doc.page.width - 88, bottom = () => doc.page.height - 56

  const head = () => {
    let x = left
    if (p.logo) {
      try { doc.image(p.logo, left, 34, { fit: [130, 46] }); x = left + 142 } catch { /* a picture that cannot be drawn is left out */ }
    }
    doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text('Emergency response plan', x, 36, { width: width - (x - left), lineBreak: false })
    doc.font('Helvetica').fontSize(10).fillColor(QUIET).text(`${p.troop ? `${p.troop} · ` : ''}${p.list.event.title}`, x, 56, { width: width - (x - left), height: 12, ellipsis: true })
    if (p.planOnly) doc.moveTo(left, 94).lineTo(left + width, 94).lineWidth(1.5).strokeColor(INK).stroke()
    else {
      doc.rect(left, 86, width, 16).fill(RED)
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#ffffff').text('CONFIDENTIAL: PERSONAL AND HEALTH INFORMATION', left, 90.5, { width, align: 'center', lineBreak: false })
    }
    doc.fillColor(INK).font('Helvetica').fontSize(10)
    doc.x = left; doc.y = 112
  }
  head()
  doc.on('pageAdded', head)

  const room = (need: number) => { if (doc.y + need > bottom()) doc.addPage() }
  const fact = (label: string, value: string, blank = 1) => {
    doc.font('Helvetica').fontSize(10)
    room(value.trim() ? Math.min(doc.heightOfString(value.trim(), { width: width - 138 }), 60) : blank * 16)
    const y = doc.y
    doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(label, left, y, { width: 130 })
    const after = doc.y
    if (value.trim()) doc.font('Helvetica').text(value.trim(), left + 138, y, { width: width - 138 })
    else for (let i = 0; i < blank; i++) doc.moveTo(left + 138, y + 12 + i * 16).lineTo(left + width, y + 12 + i * 16).lineWidth(0.5).strokeColor(LINE).stroke()
    doc.y = Math.max(doc.y, after, y + (value.trim() ? 0 : blank * 16)) + 7
    doc.x = left
  }
  const title = (text: string) => {
    room(60)
    doc.moveDown(0.4); doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(text, left, doc.y)
    doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).lineWidth(1).strokeColor(INK).stroke(); doc.y += 9
  }
  /** Words in paragraphs; a short line on its own with no full stop is a small heading. */
  const words = (text: string) => {
    for (const para of text.trim().split(/\n/)) {
      const t = para.trim()
      if (!t) { doc.y += 5; continue }
      const heading = t.length < 60 && !/[.;,]$/.test(t) && !/[:\d]/.test(t) && text.trim().includes('\n')
      doc.font(heading ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(INK).text(t, left, doc.y, { width, lineGap: 1.5 })
      doc.y += 3
    }
    doc.x = left
  }
  const table = (cols: { t: string; w: number }[], rows: Cell[][]) => {
    const c = cols.map((x) => ({ ...x, w: x.w * width }))
    const xs = c.map((_, i) => left + c.slice(0, i).reduce((n, k) => n + k.w, 0))
    const heading = () => {
      const y = doc.y
      doc.rect(left, y, width, 17).fill('#e8e8e8')
      doc.font('Helvetica-Bold').fontSize(9).fillColor(INK)
      c.forEach((k, i) => doc.text(k.t, xs[i]! + 4, y + 4.5, { width: k.w - 8, lineBreak: false }))
      doc.y = y + 17
    }
    room(60)
    heading()
    for (const row of rows) {
      const cells = row.map((x) => (typeof x === 'string' ? { text: x } : x))
      doc.font('Helvetica').fontSize(9)
      const h = Math.max(...cells.map((x, i) => doc.heightOfString(`${x.text}${x.under ? `\n${x.under}` : ''}` || ' ', { width: c[i]!.w - 8 }))) + 9
      if (doc.y + h > bottom()) { doc.addPage(); heading() }
      const y = doc.y
      cells.forEach((x, i) => {
        doc.font(x.bold || x.red ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(x.red ? RED : INK).text(x.text, xs[i]! + 4, y + 4.5, { width: c[i]!.w - 8 })
        if (x.under) doc.font('Helvetica').fillColor(QUIET).text(x.under, xs[i]! + 4, doc.y, { width: c[i]!.w - 8 })
      })
      doc.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(0.5).strokeColor(LINE).stroke()
      doc.y = y + h
    }
    doc.x = left; doc.y += 6
  }

  // The page to act from.
  const youth = p.going?.youth ?? p.list.people.filter((x) => x.kind === 'youth').length, adults = p.going?.adults ?? p.list.people.length - youth
  title('The outing')
  fact('Outing', p.list.event.title)
  fact('When', p.when)
  fact('Where', p.list.event.location)
  // The pin a leader set: what a 911 operator can be given where there is no street address.
  const pin = p.list.event.pin
  if (pin) fact('Map position', `${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)} (latitude, longitude)`)
  fact('Going', [youth ? `${youth} youth` : '', adults ? `${adults} ${adults === 1 ? 'adult' : 'adults'}` : ''].filter(Boolean).join(' and ') || 'Nobody has said yes yet')
  title('Who to turn to')
  fact('Scouter in charge', [p.list.scouterInCharge, p.inChargePhone].filter(Boolean).join(', '))
  fact('First aiders', p.firstAiders)
  if (p.emergencyDriver) fact('Emergency driver', p.emergencyDriver)
  fact('Contact at home', p.list.emergencyContact)
  title('If something happens')
  fact('Emergency numbers', p.numbers || '911')
  fact('Nearest hospital', p.hospital, 2)
  fact('Meeting point', p.meetingPoint)
  if (p.planOnly) fact('Emergency contacts', 'The list of everyone going, with family contacts and health details, is carried by the Scouter in charge. It is not part of this copy.')
  const flagged = p.planOnly ? [] : p.list.people.filter((x) => real(x.allergies))
  if (flagged.length) {
    title('Allergies')
    for (const x of flagged) fact(x.name, x.allergies.join('; '))
  }

  // The plan in full.
  doc.addPage()
  let n = 0
  const section = (name: string) => title(`${++n}. ${name}`)
  if (p.contacts?.trim()) { section('Contacts'); words(p.contacts) }
  section('First aid')
  if (p.firstAiders.trim()) fact('First aiders', p.firstAiders)
  if (p.kits?.trim()) fact('First aid kits', p.kits)
  if (p.emergencyDriver?.trim()) fact('Emergency driver', p.emergencyDriver)
  if (p.scouters?.length) table([{ t: 'Scouter', w: 0.26 }, { t: 'Training', w: 0.42 }, { t: 'First aid', w: 0.32 }], p.scouters.map((s) => [{ text: s.name, bold: true }, s.training || '—', s.firstAid ? { text: s.firstAid, red: s.expired } : '—']))
  else if (!p.firstAiders.trim()) words('No Scouter has said yes to this outing yet.')
  if (p.procedures?.trim()) { section('Emergency procedures'); words(p.procedures) }
  if (p.communications?.trim()) { section('Communications'); words(p.communications) }
  section('Evacuation')
  fact('Meeting point', p.meetingPoint)
  if (p.evacuation?.trim()) words(p.evacuation)
  section('Nearest hospital')
  if (p.hospital.trim()) words(p.hospital)
  else fact('Hospital', '', 3)
  if (p.map) {
    const high = (p.map.high / p.map.wide) * width
    room(high + 34)
    doc.y += 4
    const y = doc.y
    drawMap(doc, p.map, left, y, width)
    doc.font('Helvetica').fontSize(8).fillColor(QUIET).text(`Red dot: the outing${p.map.route ? `. Green H: ${p.map.route.name}. Blue line: the way by road` : ''}. Map © OpenStreetMap contributors.`, left, y + high + 4, { width })
    doc.fillColor(INK).fontSize(10)
    doc.x = left; doc.y += 8
  }
  if (p.equipment?.trim()) { section('Equipment in use'); words(p.equipment) }
  section('Risks and how they are handled')
  if (p.risks?.length) table([{ t: 'Risk', w: 0.27 }, { t: 'How it is handled', w: 0.55 }, { t: 'Lead', w: 0.18 }], p.risks.map((r) => [{ text: r.risk, bold: true }, r.plan, r.lead]))
  else words('No risks have been listed for this outing.')
  section('Incident reports')
  words('Anything beyond a bandage, and every head injury, is recorded in the tracker on the day and reported to Scouts Canada Safe Scouting. What happened is looked at afterwards and brought to the Group Commissioner.')

  // Everyone going: on the leaders' copy only.
  if (p.list.people.length && !p.planOnly) {
    doc.addPage()
    title('Appendix: everyone going')
    table([{ t: 'Name', w: 0.2 }, { t: 'Reach the family', w: 0.27 }, { t: 'Allergies', w: 0.19 }, { t: 'Diet', w: 0.14 }, { t: 'Health', w: 0.2 }], p.list.people.map((x) => [
      { text: x.name, bold: true, under: [x.kind === 'youth' ? x.patrol : 'Scouter', x.birthdate ? `born ${x.birthdate}` : ''].filter(Boolean).join(' · ') },
      [...x.phones, ...x.address, ...x.familyEmails].join('\n'), { text: x.allergies.join('\n'), red: real(x.allergies) }, x.diet.join('\n'), x.health.join('\n'),
    ]))
  }

  // The foot of every page, once the number of pages is known.
  doc.removeAllListeners('pageAdded')
  const pages = doc.bufferedPageRange()
  const printed = new Date().toLocaleString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' })
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i)
    doc.page.margins.bottom = 0
    const y = doc.page.height - 44
    doc.moveTo(left, y - 6).lineTo(left + width, y - 6).lineWidth(0.5).strokeColor(LINE).stroke()
    doc.font('Helvetica').fontSize(8).fillColor(QUIET)
    doc.text(`${p.planOnly ? 'Accompanies the Adventure Application Form. ' : 'Private. Shred or delete after the outing. '}Printed ${printed}${p.printedBy ? ` by ${p.printedBy}` : ''}.`, left, y, { width: width - 70, lineBreak: false })
    doc.text(`Page ${i + 1} of ${pages.count}`, left + width - 70, y, { width: 70, align: 'right', lineBreak: false })
  }
  doc.end()
  return done
}
