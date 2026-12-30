// The badge catalogue: the same for everyone signed in, parents and youth too.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely } from 'kysely'
import { randomBytes } from 'node:crypto'
import { BADGE_PICTURE_MAX_BYTES, BadgeDetail, BadgesHiddenInput, BadgeSummary, Problem, staff, TroopBadgeInput } from 'shared'
import type { Database } from '../db.js'
import { audit, sectionOf, signsOff } from '../rules.js'

const SUMMARY = ['id', 'name', 'short_name', 'type', 'category', 'oas_skill', 'oas_stage', 'troop_made'] as const

export function badgeRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: BADGE_PICTURE_MAX_BYTES }, (_req, body, done) => done(null, body))
    const Id = Type.Object({ id: Type.String({ pattern: '^[a-z0-9_]{1,80}$' }) })

    const summaryQuery = () =>
      db.selectFrom('badge').select([...SUMMARY, (eb) => eb('image', 'is not', null).as('has_image')]).where('retired', '=', false)

    type Row = Awaited<ReturnType<ReturnType<typeof summaryQuery>['executeTakeFirstOrThrow']>>
    const summary = (b: Row) => ({
      id: b.id, name: b.name, shortName: b.short_name, type: b.type, category: b.category,
      oasSkill: b.oas_skill, oasStage: b.oas_stage, troopMade: b.troop_made, hasImage: !!b.has_image,
    })

    // The section's list. Scouter training (Wood Badge, type "Other") is not shown to youth and families,
    // and neither is what the section has chosen to hide. ?hidden=true gives only the hidden ones, to those who may bring them back.
    app.get('/api/badges', { schema: { querystring: Type.Object({ hidden: Type.Optional(Type.Boolean()) }), response: { 200: Type.Array(BadgeSummary), 403: Problem } } }, async (req, reply) => {
      const section = sectionOf(req.me!)
      const hidden = db.selectFrom('badge_hidden').select('badge_id').where('section_id', '=', section)
      if (req.query.hidden && !signsOff(req.me!)) return reply.code(403).send({ error: 'not allowed' })
      return (await summaryQuery().where(sql<boolean>`sections @> array[${section}::integer]`)
        .where('id', req.query.hidden ? 'in' : 'not in', hidden)
        .$if(!staff(req.me!.role), (q) => q.where((eb) => eb.or([eb('type', '<>', 'Other'), eb('troop_made', '=', true)])))
        .orderBy('oas_skill').orderBy('oas_stage').orderBy('name').execute()).map(summary)
    })
    app.put('/api/badges/hidden', { schema: { body: BadgesHiddenInput, response: { 204: Type.Null(), 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!signsOff(me)) return reply.code(403).send({ error: 'not allowed' })
      const section = sectionOf(me)
      const ids = (await db.selectFrom('badge').select('id').where('id', 'in', req.body.ids).where(sql<boolean>`sections @> array[${section}::integer]`).execute()).map((b) => b.id)
      if (ids.length) {
        if (req.body.hidden) await db.insertInto('badge_hidden').values(ids.map((badge_id) => ({ section_id: section, badge_id }))).onConflict((oc) => oc.doNothing()).execute()
        else await db.deleteFrom('badge_hidden').where('section_id', '=', section).where('badge_id', 'in', ids).execute()
        await audit(db, me, req.body.hidden ? 'badges hidden from the section list' : 'badges shown on the section list again', { section, badges: ids.length })
      }
      return reply.code(204).send(null)
    })

    app.get('/api/badges/:id', { schema: { params: Id, response: { 200: BadgeDetail, 404: Problem } } }, async (req, reply) => {
      // A retired troop badge is still there for whoever follows a link to it.
      const b = await db.selectFrom('badge').select([...SUMMARY, (eb) => eb('image', 'is not', null).as('has_image')]).select(['logic', 'purpose', 'notes', 'resources', 'retired']).where('id', '=', req.params.id).where((eb) => eb.or([eb('retired', '=', false), eb('troop_made', '=', true)])).executeTakeFirst()
      if (!b || (b.type === 'Other' && !b.troop_made && !staff(req.me!.role))) return reply.code(404).send({ error: 'no such badge' })
      const requirements = await db.selectFrom('requirement').select(['id', 'code', 'text', 'detail', 'counts', 'sub_logic', 'auto_logic'])
        .where('badge_id', '=', b.id).orderBy('position').execute()
      return {
        ...summary(b), logic: b.logic, retired: b.retired, mayEdit: b.troop_made && signsOff(req.me!), purpose: b.purpose, notes: b.notes, resources: b.resources,
        requirements: requirements.map((r) => ({ id: r.id, code: r.code, text: r.text, detail: r.detail, counts: r.counts, subLogic: r.sub_logic, autoLogic: r.auto_logic })),
      }
    })

    // Troop badges: made up and kept by leaders who sign off badges. Scouts Canada's own are not changed here.
    const no = { error: 'not allowed' }
    const kind = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png' : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : undefined)
    const troopBadge = (id: string) => db.selectFrom('badge').select(['id', 'name']).where('id', '=', id).where('troop_made', '=', true).executeTakeFirst()

    app.post('/api/badges', { schema: { body: TroopBadgeInput, response: { 201: Type.Object({ id: Type.String() }), 403: Problem } } }, async (req, reply) => {
      if (!signsOff(req.me!)) return reply.code(403).send(no)
      const id = `troop_${randomBytes(5).toString('hex')}`
      const name = req.body.name.trim()
      const reqs = req.body.requirements.map((r, i) => ({ id: `${id}.${i + 1}`, badge_id: id, code: String(i + 1), position: i + 1, text: r.text.trim() }))
      await db.transaction().execute(async (tx) => {
        await tx.insertInto('badge').values({ id, name, short_name: name, type: 'Troop', troop_made: true, sections: [sectionOf(req.me!)], purpose: req.body.purpose.trim(), logic: reqs.map((r) => r.code).join('&') }).execute()
        await tx.insertInto('requirement').values(reqs).execute()
      })
      await audit(db, req.me!, 'troop badge added', { badge: id, name })
      return reply.code(201).send({ id })
    })

    app.put('/api/badges/:id', { schema: { params: Id, body: TroopBadgeInput, response: { 200: Type.Object({ id: Type.String() }), 400: Problem, 403: Problem, 404: Problem, 409: Problem } } }, async (req, reply) => {
      if (!signsOff(req.me!)) return reply.code(403).send(no)
      const b = await troopBadge(req.params.id)
      if (!b) return reply.code(404).send({ error: 'Only badges made here can be changed.' })
      const before = await db.selectFrom('requirement').select(['id', 'code']).where('badge_id', '=', b.id).execute()
      const kept = new Set(req.body.requirements.map((r) => r.id).filter((x): x is string => !!x))
      if ([...kept].some((id) => !before.some((r) => r.id === id))) return reply.code(400).send({ error: 'That requirement is not part of this badge.' })
      const gone = before.filter((r) => !kept.has(r.id)).map((r) => r.id)
      // Taking a requirement away would take its sign-offs with it.
      if (gone.length && (await db.selectFrom('requirement_mark').select('member_id').where('requirement_id', 'in', gone).limit(1).executeTakeFirst()))
        return reply.code(409).send({ error: 'A requirement someone has already done cannot be removed. Change its wording instead.' })
      // A requirement keeps its id for good (sign-offs hang on it); its number is simply its place in the list.
      let next = Math.max(0, ...before.map((r) => Number(r.id.slice(b.id.length + 1)) || 0))
      const rows = req.body.requirements.map((r, i) => ({ id: r.id ?? `${b.id}.${++next}`, text: r.text.trim(), position: i + 1, isNew: !r.id }))
      await db.transaction().execute(async (tx) => {
        if (gone.length) await tx.deleteFrom('requirement').where('id', 'in', gone).execute()
        // Out of the way first, so that no two share a number while they swap places.
        await tx.updateTable('requirement').set({ code: sql<string>`'was-' || code` }).where('badge_id', '=', b.id).execute()
        for (const r of rows) {
          if (r.isNew) await tx.insertInto('requirement').values({ id: r.id, badge_id: b.id, code: String(r.position), position: r.position, text: r.text }).execute()
          else await tx.updateTable('requirement').set({ text: r.text, position: r.position, code: String(r.position) }).where('id', '=', r.id).execute()
        }
        const name = req.body.name.trim()
        await tx.updateTable('badge').set({ name, short_name: name, purpose: req.body.purpose.trim(), logic: rows.map((r) => r.position).join('&'), retired: req.body.retired ?? false, updated_at: new Date() }).where('id', '=', b.id).execute()
      })
      await audit(db, req.me!, 'troop badge changed', { badge: b.id, retired: req.body.retired ?? false })
      return { id: b.id }
    })

    app.put('/api/badges/:id/image', { bodyLimit: BADGE_PICTURE_MAX_BYTES, schema: { params: Id, response: { 204: Type.Null(), 400: Problem, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!signsOff(req.me!)) return reply.code(403).send(no)
      if (!(await troopBadge(req.params.id))) return reply.code(404).send({ error: 'Only badges made here can be changed.' })
      const data = req.body
      const type = Buffer.isBuffer(data) ? kind(data) : undefined
      if (!Buffer.isBuffer(data) || !type) return reply.code(400).send({ error: 'The picture must be a PNG, JPEG or WebP file.' })
      await db.updateTable('badge').set({ image: data, image_type: type, updated_at: new Date() }).where('id', '=', req.params.id).execute()
      await audit(db, req.me!, 'troop badge picture set', { badge: req.params.id })
      return reply.code(204).send(null)
    })

    // Badge pictures change only with a new catalogue: let browsers keep them a day.
    app.get('/api/badges/:id/image', { schema: { params: Id } }, async (req, reply) => {
      const b = await db.selectFrom('badge').select(['image', 'image_type']).where('id', '=', req.params.id).executeTakeFirst()
      if (!b?.image || !b.image_type) return reply.code(404).send({ error: 'no picture' })
      return reply.type(b.image_type).header('cache-control', req.params.id.startsWith('troop_') ? 'private, no-cache' : 'private, max-age=86400').send(b.image)
    })
  }
}
