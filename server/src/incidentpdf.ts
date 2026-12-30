// One incident as a PDF, for the Group Committee's file.
import PDFDocument from 'pdfkit'

export interface IncidentReport {
  group: string; id: number; title: string; kind: string; happenedOn: string; event: string
  what: string; action: string; reportedBy: string; recordedAt: string
  reviewedBy: string; reviewedAt: string; reviewNote: string; printedBy: string; printedAt: string
}

export function incidentPdf(r: IncidentReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 54, info: { Title: `Incident report ${r.id}` } })
    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject)
    const width = doc.page.width - 108
    doc.font('Helvetica-Bold').fontSize(18).text('Incident report', { width })
    doc.font('Helvetica').fontSize(10).fillColor('#555555').text([r.group, `Report no. ${r.id}`, 'Confidential'].filter(Boolean).join('  ·  '), { width })
    doc.moveDown(0.6).moveTo(54, doc.y).lineTo(54 + width, doc.y).strokeColor('#bbbbbb').stroke().moveDown(0.8)
    const field = (label: string, value: string) => {
      if (!value) return
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#555555').text(label.toUpperCase(), { width })
      doc.font('Helvetica').fontSize(11).fillColor('#111111').text(value, { width }).moveDown(0.7)
    }
    doc.font('Helvetica-Bold').fontSize(14).fillColor('#111111').text(r.title, { width }).moveDown(0.6)
    field('Date', r.happenedOn)
    field('Kind', r.kind)
    field('At', r.event)
    field('What happened', r.what)
    field('What was done', r.action)
    field('Recorded by', `${r.reportedBy}, ${r.recordedAt}`)
    field('Reviewed', r.reviewedAt ? `${r.reviewedBy}, ${r.reviewedAt}${r.reviewNote ? `\n${r.reviewNote}` : ''}` : 'Not yet reviewed')
    doc.moveDown(1.5)
    for (const who of ['Group Commissioner', 'Group Committee']) {
      doc.font('Helvetica').fontSize(10).fillColor('#111111').text(`${who}: ______________________________    Date: ______________`, { width }).moveDown(1.2)
    }
    doc.font('Helvetica').fontSize(8).fillColor('#555555').text(`Printed by ${r.printedBy}, ${r.printedAt}.`, 54, doc.page.height - 80, { width })
    doc.end()
  })
}
