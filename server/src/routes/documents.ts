// What printed documents are headed with (the troop's name, its logo, the emergency numbers),
// set by IT; and the hospitals near a place, for an outing's emergency response plan.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import type { Kysely } from 'kysely'
import { Directions, Documents, DocumentsInput, Hospitals, LOGO_MAX_BYTES, Problem, RiskList, RiskListInput, STANDARD_RISKS, type EventRisk } from 'shared'
import type { Database } from '../db.js'
import { audit, has, schedules } from '../rules.js'
import { directionsBetween, hospitalsNear } from '../hospitals.js'

const kind = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png' : undefined)

/** The standing words of an emergency response plan, until IT writes the troop's own. */
export const STANDING = {
  erp_procedures: `Injuries
The most qualified first aider present takes charge until medical help arrives: they assess the injury and direct the other Scouters to call for help and to look after the rest of the group. For anything serious, call 911 and follow the operator's direction, which overrides this plan. Youth are not driven from the site unless safety requires it. Minor injuries are treated by the first aiders. Parents are told of any first aid given and of every head injury, even when no concussion is suspected. The incident is recorded in the tracker and reported to Scouts Canada Safe Scouting.

Lost or missing youth
Gather the group and find out where and when the youth was last seen. Search the immediate area in pairs, staying in sight of one another and blowing a whistle every two minutes. If the youth is not found within 10 minutes, call 911, then the parents and the Group Commissioner. One Scouter stays at the meeting point to work with the search teams.

Severe weather, fire and evacuation
In thunder and lightning, high wind, whiteout or fire, move the group to the nearest shelter or to the meeting point, count everyone against the attendance list, and follow the direction of the site's staff and of emergency services.`,
  erp_communications: `Cell phones are used to reach parents and emergency services; a landline is used for a medical emergency where there is one, so the caller's location is known. Every Scouter can reach the family contact list in the tracker, and the Scouter in charge carries a printed copy. Cell coverage is checked before the outing; where it is poor, the Scouters agree beforehand on the nearest place with coverage or a landline. Anyone else who must be told of an incident (a camp warden, for one) is named in this plan.`,
  erp_kits: '',
  erp_contacts: '',
} as const

/** The name and numbers on printed documents; the name falls back to the group and section on the forms. */
export async function documents(db: Kysely<Database>): Promise<Documents> {
  const rows = new Map((await db.selectFrom('troop_setting').selectAll().where('key', 'in', ['doc_name', 'emergency_numbers', 'group', 'section', ...Object.keys(STANDING)]).execute()).map((r) => [r.key, r.value]))
  const words = (key: keyof typeof STANDING) => rows.get(key) || STANDING[key]
  const own = await db.selectFrom('troop_picture').select('key').where('key', '=', 'logo').executeTakeFirst()
  return { name: rows.get('doc_name') || [rows.get('group'), rows.get('section')].filter(Boolean).join(' '), numbers: rows.get('emergency_numbers') || '911', ownLogo: !!own, contacts: words('erp_contacts'), procedures: words('erp_procedures'), communications: words('erp_communications'), kits: words('erp_kits') }
}
/** The risks a leader picks from for an outing: the troop's own list, or the one the site comes with. */
export async function riskList(db: Kysely<Database>): Promise<RiskList> {
  const row = await db.selectFrom('troop_setting').select('value').where('key', '=', 'standard_risks').executeTakeFirst()
  let own: EventRisk[] = []
  try { own = row?.value ? (JSON.parse(row.value) as EventRisk[]) : [] } catch { own = [] }
  return own.length ? { risks: own, own: true } : { risks: STANDARD_RISKS, own: false }
}
/** The logo as a PDF can draw it (PNG or JPEG): the troop's own, or the one the site comes with. */
export async function logoForPrint(db: Kysely<Database>, webDir?: string): Promise<Buffer | null> {
  const own = await db.selectFrom('troop_picture').select('image').where('key', '=', 'logo').executeTakeFirst()
  if (own) return own.image
  return webDir ? readFile(join(webDir, 'logo-wide.png')).catch(() => null) : null
}

export function documentRoutes(db: Kysely<Database>, webDir?: string, fetcher: typeof fetch = fetch): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: LOGO_MAX_BYTES }, (_req, body, done) => done(null, body))

    // The logo at the top of every page: for anyone signed in.
    app.get('/api/logo', async (_req, reply) => {
      const own = await db.selectFrom('troop_picture').select(['image', 'image_type']).where('key', '=', 'logo').executeTakeFirst()
      if (own) return reply.type(own.image_type).header('cache-control', 'private, no-cache').send(own.image)
      const builtIn = webDir ? await readFile(join(webDir, 'logo-wide.webp')).catch(() => null) : null
      if (!builtIn) return reply.code(404).send({ error: 'no logo' })
      return reply.type('image/webp').header('cache-control', 'private, no-cache').send(builtIn)
    })

    app.get('/api/it/documents', { schema: { response: { 200: Documents, 403: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'it')) return reply.code(403).send(no)
      return documents(db)
    })
    app.put('/api/it/documents', { schema: { body: DocumentsInput, response: { 200: Documents, 403: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'it')) return reply.code(403).send(no)
      for (const [key, value] of [['doc_name', req.body.name.trim()], ['emergency_numbers', req.body.numbers.trim()], ['erp_contacts', req.body.contacts.trim()], ['erp_procedures', req.body.procedures.trim()], ['erp_communications', req.body.communications.trim()], ['erp_kits', req.body.kits.trim()]] as const)
        await db.insertInto('troop_setting').values({ key, value }).onConflict((oc) => oc.column('key').doUpdateSet({ value })).execute()
      await audit(db, req.me!, 'documents heading changed', {})
      return documents(db)
    })
    app.put('/api/it/logo', { bodyLimit: LOGO_MAX_BYTES, schema: { response: { 204: Type.Null(), 400: Problem, 403: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'it')) return reply.code(403).send(no)
      const data = req.body
      const type = Buffer.isBuffer(data) ? kind(data) : undefined
      if (!Buffer.isBuffer(data) || !type) return reply.code(400).send({ error: 'The logo must be a PNG or JPEG file.' })
      await db.insertInto('troop_picture').values({ key: 'logo', image: data, image_type: type }).onConflict((oc) => oc.column('key').doUpdateSet({ image: data, image_type: type, updated_at: new Date() })).execute()
      await audit(db, req.me!, 'logo changed', { bytes: data.length })
      return reply.code(204).send(null)
    })
    app.delete('/api/it/logo', { schema: { response: { 204: Type.Null(), 403: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'it')) return reply.code(403).send(no)
      await db.deleteFrom('troop_picture').where('key', '=', 'logo').execute()
      await audit(db, req.me!, 'logo removed', {})
      return reply.code(204).send(null)
    })

    // The list of risks to pick from: read by whoever plans events, changed by IT.
    app.get('/api/risks', { schema: { response: { 200: RiskList, 403: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!) && !has(req.me!, 'it')) return reply.code(403).send(no)
      return riskList(db)
    })
    app.put('/api/it/risks', { schema: { body: RiskListInput, response: { 200: RiskList, 403: Problem } } }, async (req, reply) => {
      if (!has(req.me!, 'it')) return reply.code(403).send(no)
      const risks = req.body.risks.map((r) => ({ risk: r.risk.trim(), plan: r.plan.trim(), lead: r.lead.trim() })).filter((r) => r.risk)
      if (risks.length) {
        const value = JSON.stringify(risks)
        await db.insertInto('troop_setting').values({ key: 'standard_risks', value }).onConflict((oc) => oc.column('key').doUpdateSet({ value })).execute()
      } else await db.deleteFrom('troop_setting').where('key', '=', 'standard_risks').execute()
      await audit(db, req.me!, 'risk list changed', { risks: risks.length })
      return riskList(db)
    })

    // The way by road from the outing to a hospital: only the two map spots go to the routing service.
    const Deg = (max: number) => Type.Number({ minimum: -max, maximum: max })
    app.get('/api/directions', { schema: { querystring: Type.Object({ fromLat: Deg(90), fromLon: Deg(180), toLat: Deg(90), toLon: Deg(180) }), response: { 200: Directions, 403: Problem, 404: Problem, 502: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send(no)
      const q = req.query
      try {
        const way = await directionsBetween({ lat: q.fromLat, lon: q.fromLon }, { lat: q.toLat, lon: q.toLon }, fetcher)
        if (!way) return reply.code(404).send({ error: 'The map knows no road between them.' })
        return way
      } catch (e) {
        req.log.warn(e)
        return reply.code(502).send({ error: 'The route could not be fetched. Try again in a minute.' })
      }
    })

    // Hospitals near where an outing is: asked of OpenStreetMap when a leader presses the button.
    app.get('/api/hospitals', { schema: { querystring: Type.Object({ near: Type.Optional(Type.String({ minLength: 3, maxLength: 200 })), lat: Type.Optional(Type.Number({ minimum: -90, maximum: 90 })), lon: Type.Optional(Type.Number({ minimum: -180, maximum: 180 })) }), response: { 200: Hospitals, 400: Problem, 403: Problem, 404: Problem, 502: Problem } } }, async (req, reply) => {
      if (!schedules(req.me!)) return reply.code(403).send(no)
      // Near the pin when there is one; otherwise near the place by its words.
      const q = req.query
      const place = q.lat !== undefined && q.lon !== undefined ? { lat: q.lat, lon: q.lon } : q.near
      if (!place) return reply.code(400).send({ error: 'Say where: a place, or a spot on the map.' })
      try {
        const found = await hospitalsNear(place, fetcher)
        if (!found) return reply.code(404).send({ error: 'The map does not know that place. Try a street address or the nearest town.' })
        return found
      } catch (e) {
        req.log.warn(e)
        return reply.code(502).send({ error: 'The map could not be reached. Try again in a minute.' })
      }
    })
  }
}
