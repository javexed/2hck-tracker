// The map on the printed emergency response plan: OpenStreetMap's map pictures around the pin,
// with the chosen hospital and the way to it drawn over them. Only tile numbers are asked for.
import type PDFDocument from 'pdfkit'

type Fetch = typeof fetch
type Spot = { lat: number; lon: number }
export interface Route { name: string; lat: number; lon: number; line: [number, number][] }
export interface PlanMap { zoom: number; left: number; top: number; wide: number; high: number; tiles: { x: number; y: number; png: Buffer }[]; pin: Spot; route: Route | null }

const TILE = 256
/** Where a spot falls on the whole-world picture at a zoom, in its pixels. */
export const pixel = (s: Spot, zoom: number): [number, number] => {
  const n = TILE * 2 ** zoom, lat = (Math.max(-85, Math.min(85, s.lat)) * Math.PI) / 180
  return [((s.lon + 180) / 360) * n, ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n]
}
/** The closest zoom at which every spot fits the picture with a margin, and the picture's top left corner. */
export function frame(spots: Spot[], wide: number, high: number, margin = 36) {
  for (let zoom = spots.length > 1 ? 16 : 14; ; zoom--) {
    const px = spots.map((s) => pixel(s, zoom)), xs = px.map((p) => p[0]), ys = px.map((p) => p[1])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    if (zoom <= 3 || (x1 - x0 <= wide - 2 * margin && y1 - y0 <= high - 2 * margin)) return { zoom, left: Math.round((x0 + x1) / 2 - wide / 2), top: Math.round((y0 + y1) / 2 - high / 2) }
  }
}

// Map pictures change rarely: kept for the life of the process so a second copy of a plan asks for nothing.
const kept = new Map<string, Buffer>()
async function tile(zoom: number, x: number, y: number, f: Fetch): Promise<Buffer> {
  const key = `${zoom}/${x}/${y}`
  const have = kept.get(key)
  if (have) return have
  const res = await f(`https://tile.openstreetmap.org/${key}.png`, { headers: { 'user-agent': 'troop-tracker/1.0' }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`map picture ${res.status}`)
  const png = Buffer.from(await res.arrayBuffer())
  if (kept.size >= 400) kept.delete(kept.keys().next().value!)
  kept.set(key, png)
  return png
}

/** The pictures for a plan's map. Null when they cannot be had: the plan prints without a map. */
export async function planMap(pin: Spot, route: Route | null, f: Fetch = fetch, wide = 683, high = 400): Promise<PlanMap | null> {
  try {
    const spots = route ? [pin, route, ...route.line.map(([lat, lon]) => ({ lat, lon }))] : [pin]
    const { zoom, left, top } = frame(spots, wide, high)
    const max = 2 ** zoom, want: { x: number; y: number }[] = []
    for (let x = Math.floor(left / TILE); x <= Math.floor((left + wide - 1) / TILE); x++)
      for (let y = Math.floor(top / TILE); y <= Math.floor((top + high - 1) / TILE); y++) if (y >= 0 && y < max) want.push({ x, y })
    if (want.length > 20) return null
    const tiles = await Promise.all(want.map(async ({ x, y }) => ({ x, y, png: await tile(zoom, ((x % max) + max) % max, y, f) })))
    return { zoom, left, top, wide, high, tiles, pin, route }
  } catch {
    return null
  }
}

/** Draw the map into a box of the page, `width` points across, and return its height. */
export function drawMap(doc: InstanceType<typeof PDFDocument>, m: PlanMap, x: number, y: number, width: number): number {
  const k = width / m.wide, height = m.high * k
  const at = (s: Spot): [number, number] => { const [px, py] = pixel(s, m.zoom); return [x + (px - m.left) * k, y + (py - m.top) * k] }
  doc.save()
  doc.rect(x, y, width, height).clip()
  doc.rect(x, y, width, height).fill('#e8e8e8')
  for (const t of m.tiles) {
    try { doc.image(t.png, x + (t.x * TILE - m.left) * k, y + (t.y * TILE - m.top) * k, { width: TILE * k + 0.3, height: TILE * k + 0.3 }) } catch { /* a picture that cannot be drawn leaves a grey square */ }
  }
  if (m.route) {
    const line = m.route.line.map(([lat, lon]) => at({ lat, lon }))
    if (line.length > 1) {
      doc.moveTo(...line[0]!)
      for (const p of line.slice(1)) doc.lineTo(...p)
      doc.lineWidth(3).lineJoin('round').lineCap('round').strokeColor('#1d4ed8').strokeOpacity(0.85).stroke()
      doc.strokeOpacity(1)
    }
    const [hx, hy] = at(m.route)
    doc.roundedRect(hx - 8, hy - 8, 16, 16, 3).fillAndStroke('#15803d', '#ffffff')
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff').text('H', hx - 8, hy - 4, { width: 16, align: 'center', lineBreak: false })
  }
  const [px, py] = at(m.pin)
  doc.lineWidth(2).circle(px, py, 7).fillAndStroke('#b42318', '#ffffff')
  doc.circle(px, py, 2.2).fill('#ffffff')
  doc.restore()
  doc.rect(x, y, width, height).lineWidth(0.75).strokeColor('#888888').stroke()
  return height
}
