// The hospitals nearest a place, from OpenStreetMap: the place's words go to its search,
// then the spot to its map query. Asked only when a leader presses the button.
export interface Hospital { name: string; address: string; phone: string; km: number; emergency: boolean; lat: number; lon: number }
type Fetch = typeof fetch
const AGENT = { 'user-agent': 'troop-tracker/1.0', accept: 'application/json' }

/**
 * "Camp Name (12 Road, Town)" is tried whole, then the address, then the name.
 * Brackets without a comma are a note ("Cabin 1"), not an address, and are never searched alone:
 * the map would find a place of that name somewhere else.
 */
export const waysToSay = (place: string) => {
  // "Name (where)": read by hand, in one pass.
  const t = place.trim(), open = t.indexOf('(')
  const m = open >= 0 && t.endsWith(')') && t.length - open > 2 ? [t, t.slice(0, open).trimEnd(), t.slice(open + 1, -1)] : null
  return [...new Set([place.trim(), ...(m ? (m[2]!.includes(',') ? [m[2]!, m[1]!] : [m[1]!]) : [])].filter((x) => x.length > 2))]
}
const km = (a: [number, number], b: [number, number]) => {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

/** Near a place by its words, or near a spot on the map (then nothing is searched by name). */
export async function hospitalsNear(place: string | { lat: number; lon: number }, f: Fetch = fetch): Promise<{ found: string; spot: { lat: number; lon: number }; hospitals: Hospital[] } | null> {
  let spot: [number, number] | null = typeof place === 'string' ? null : [place.lat, place.lon], found = ''
  for (const q of typeof place === 'string' ? waysToSay(place) : []) {
    const res = await f(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=ca&q=${encodeURIComponent(q)}`, { headers: AGENT, signal: AbortSignal.timeout(10000) })
    if (!res.ok) throw new Error(`The map search answered ${res.status}.`)
    const hit = ((await res.json()) as { lat: string; lon: string; display_name: string }[])[0]
    if (hit) { spot = [Number(hit.lat), Number(hit.lon)]; found = hit.display_name; break }
  }
  if (!spot) return null
  const query = `[out:json][timeout:20];nwr(around:100000,${spot[0]},${spot[1]})[amenity=hospital][name];out center tags;`
  const res = await f('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { ...AGENT, 'content-type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(25000) })
  if (!res.ok) throw new Error(`The map answered ${res.status}.`)
  const all = ((await res.json()) as { elements: { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[] }).elements
  const hospitals = all.flatMap((e) => {
    const t = e.tags ?? {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon
    if (lat === undefined || lon === undefined || !t.name || t.emergency === 'no') return []
    const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ')
    return [{ name: t.name, address: [street, t['addr:city']].filter(Boolean).join(', '), phone: t.phone ?? t['contact:phone'] ?? '', km: Math.round(km(spot!, [lat, lon]) * 10) / 10, emergency: t.emergency === 'yes', lat, lon }]
  }).sort((a, b) => a.km - b.km)
  // The same hospital is often drawn twice (a building and its grounds).
  return { found, spot: { lat: spot[0], lon: spot[1] }, hospitals: hospitals.filter((h, i) => hospitals.findIndex((x) => x.name === h.name) === i).slice(0, 4) }
}

/** A route's shape as the routing service packs it: a polyline with six decimal places. */
export function unpack(shape: string): [number, number][] {
  const out: [number, number][] = []
  let i = 0, lat = 0, lon = 0
  const next = () => {
    let result = 0, shift = 0, b = 0
    do { b = shape.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20 && i < shape.length)
    return result & 1 ? ~(result >> 1) : result >> 1
  }
  while (i < shape.length) { lat += next(); lon += next(); out.push([lat / 1e6, lon / 1e6]) }
  return out
}
const far = (km: number) => (km >= 10 ? `${Math.round(km)} km` : km >= 0.975 ? `${Math.round(km * 10) / 10} km` : `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m`)
/**
 * The way by road between two spots, from OpenStreetMap's routing service: only the two spots are sent.
 * Null when there is no road between them.
 */
export async function directionsBetween(from: { lat: number; lon: number }, to: { lat: number; lon: number }, f: Fetch = fetch): Promise<{ km: number; minutes: number; steps: string[]; line: [number, number][] } | null> {
  const res = await f('https://valhalla1.openstreetmap.de/route', {
    method: 'POST', headers: { ...AGENT, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ locations: [from, to], costing: 'auto', units: 'kilometers', directions_options: { language: 'en-CA' } }),
  })
  if (res.status === 400) return null
  if (!res.ok) throw new Error(`The route service answered ${res.status}.`)
  const trip = ((await res.json()) as { trip?: { summary: { length: number; time: number }; legs: { shape?: string; maneuvers: { instruction: string; length: number }[] }[] } }).trip
  const turns = trip?.legs[0]?.maneuvers
  if (!trip || !turns?.length) return null
  // "Turn left onto Main Street. Go 2 km." The last line says which side it is on.
  const steps = turns.map((m, i) => (m.length >= 0.03 && i < turns.length - 1 ? `${m.instruction} Go ${far(m.length)}.` : m.instruction)).slice(0, 60)
  // The road itself, to draw: thinned to a few hundred points.
  const all = unpack(trip.legs[0]?.shape ?? ''), every = Math.max(1, Math.ceil(all.length / 400))
  const line = all.filter((_, i) => i % every === 0 || i === all.length - 1)
  return { km: Math.round(trip.summary.length * 10) / 10, minutes: Math.max(1, Math.round(trip.summary.time / 60)), steps, line }
}
