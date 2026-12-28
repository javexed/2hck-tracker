// The badge box: how many of each badge are on hand, which awarded badges have
// been handed out, and so what to order. For leaders who sign off badges.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely } from 'kysely'
import { HandOutInput, Inventory, Problem, StockInput } from 'shared'
import type { Database } from '../db.js'
import { audit, membersWithin, signsOff, sectionOf } from '../rules.js'

export function inventoryRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    const BadgeId = Type.Object({ badgeId: Type.String({ maxLength: 80 }) })

    /** A section's box of badges, and its own members' awards. */
    async function inventory(section: number): Promise<Inventory> {
      const awards = await db.selectFrom('badge_award').innerJoin('member', 'member.id', 'badge_award.member_id').where('member.section_id', '=', section)
        .select(['badge_award.member_id', 'badge_award.badge_id', 'badge_award.at', 'badge_award.presented_on', 'badge_award.presented_by', 'member.first_name', 'member.last_name', 'member.status']).execute()
      const stock = await db.selectFrom('badge_stock').selectAll().where('section_id', '=', section).execute()
      const ids = [...new Set([...awards.map((a) => a.badge_id), ...stock.map((s) => s.badge_id)])]
      const badges = ids.length ? await db.selectFrom('badge').select(['id', 'name', 'type']).select((eb) => eb('image', 'is not', null).as('has_image')).where('id', 'in', ids).orderBy('name').execute() : []
      // Someone who has left is not waiting for a badge.
      const waiting = awards.filter((a) => !a.presented_on && a.status === 'active')
      const rows = badges.map((b) => {
        const s = stock.find((x) => x.badge_id === b.id)
        const owed = waiting.filter((a) => a.badge_id === b.id).length
        const onHand = s?.on_hand ?? 0, minimum = s?.minimum ?? 0
        return { badgeId: b.id, name: b.name, type: b.type, hasImage: !!b.has_image, onHand, minimum, owed, handedOut: awards.filter((a) => a.badge_id === b.id && a.presented_on).length, toOrder: Math.max(0, owed + minimum - onHand) }
      })
      const left = new Map(rows.map((r) => [r.badgeId, r.onHand]))
      const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10)
      const dayOf = (d: string | Date) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10))
      return {
        badges: rows,
        recent: awards.filter((a) => a.presented_on && dayOf(a.presented_on) >= since && !/ScoutsTracker/.test(a.presented_by))
          .sort((a, b) => dayOf(b.presented_on!).localeCompare(dayOf(a.presented_on!)) || a.last_name.localeCompare(b.last_name))
          .map((a) => ({ memberId: a.member_id, name: `${a.first_name} ${a.last_name}`.trim(), badgeId: a.badge_id, badgeName: rows.find((r) => r.badgeId === a.badge_id)?.name ?? a.badge_id, handedOn: dayOf(a.presented_on!), by: a.presented_by })),
        // Oldest first: they have waited longest, and get what is in the box first.
        waiting: waiting.sort((a, b) => a.at.getTime() - b.at.getTime()).map((a) => {
          const have = left.get(a.badge_id) ?? 0
          left.set(a.badge_id, have - 1)
          return { memberId: a.member_id, name: `${a.first_name} ${a.last_name}`.trim(), badgeId: a.badge_id, badgeName: rows.find((r) => r.badgeId === a.badge_id)?.name ?? a.badge_id, awardedOn: a.at.toISOString(), inStock: have > 0 }
        }),
      }
    }

    app.get('/api/inventory', { schema: { response: { 200: Inventory, 403: Problem } } }, async (req, reply) => {
      if (!signsOff(req.me!)) return reply.code(403).send(no)
      return inventory(sectionOf(req.me!))
    })

    app.put('/api/inventory/:badgeId', { schema: { params: BadgeId, body: StockInput, response: { 200: Inventory, 403: Problem, 404: Problem } } }, async (req, reply) => {
      if (!signsOff(req.me!)) return reply.code(403).send(no)
      if (!(await db.selectFrom('badge').select('id').where('id', '=', req.params.badgeId).executeTakeFirst())) return reply.code(404).send({ error: 'no such badge' })
      const set = { on_hand: req.body.onHand, minimum: req.body.minimum, updated_at: new Date() }
      await db.insertInto('badge_stock').values({ badge_id: req.params.badgeId, section_id: sectionOf(req.me!), ...set }).onConflict((oc) => oc.columns(['badge_id', 'section_id']).doUpdateSet(set)).execute()
      await audit(db, req.me!, 'badge stock counted', { badge: req.params.badgeId, onHand: req.body.onHand })
      return inventory(sectionOf(req.me!))
    })

    // Handing out takes each badge from the box (never below none).
    app.post('/api/inventory/hand-out', { schema: { body: HandOutInput, response: { 200: Inventory, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!signsOff(me)) return reply.code(403).send(no)
      let done = 0
      const mine = new Set(await membersWithin(db, me, [...new Set(req.body.awards.map((a) => a.memberId))]))
      await db.transaction().execute(async (tx) => {
        for (const a of req.body.awards) {
          if (!mine.has(a.memberId)) continue
          const row = await tx.updateTable('badge_award').set({ presented_on: req.body.on, presented_by: me.name }).where('member_id', '=', a.memberId).where('badge_id', '=', a.badgeId).where('presented_on', 'is', null).returning('badge_id').executeTakeFirst()
          if (!row) continue
          done++
          await tx.updateTable('badge_stock').set({ on_hand: sql<number>`greatest(on_hand - 1, 0)`, updated_at: new Date() }).where('badge_id', '=', a.badgeId).where('section_id', '=', sectionOf(me)).execute()
        }
      })
      await audit(db, me, 'badges handed out', { count: done, on: req.body.on })
      return inventory(sectionOf(req.me!))
    })

    // A mistake: not handed out after all. The badge goes back in the box.
    app.post('/api/inventory/take-back', { schema: { body: Type.Object({ memberId: Type.Integer({ minimum: 1 }), badgeId: Type.String({ maxLength: 80 }) }), response: { 200: Inventory, 403: Problem } } }, async (req, reply) => {
      const me = req.me!
      if (!signsOff(me)) return reply.code(403).send(no)
      if (!(await membersWithin(db, me, [req.body.memberId])).length) return inventory(sectionOf(me))
      const row = await db.updateTable('badge_award').set({ presented_on: null, presented_by: '' }).where('member_id', '=', req.body.memberId).where('badge_id', '=', req.body.badgeId).where('presented_on', 'is not', null).returning('badge_id').executeTakeFirst()
      if (row) {
        await db.updateTable('badge_stock').set({ on_hand: sql<number>`on_hand + 1`, updated_at: new Date() }).where('badge_id', '=', row.badge_id).where('section_id', '=', sectionOf(me)).execute()
        await audit(db, me, 'badge taken back', { member: req.body.memberId, badge: row.badge_id })
      }
      return inventory(sectionOf(req.me!))
    })
  }
}
