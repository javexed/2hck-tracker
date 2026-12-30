// A member's badge progress, for whoever may see the member.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely } from 'kysely'
import { MemberBadge, MemberProgress, Problem, type Me } from 'shared'
import type { Database } from '../db.js'
import { loadCatalogue, loadRecords, progressOf, type Catalogue } from '../progress.js'
import { marksReady, ownMemberIds, seesRoster, signsOff } from '../rules.js'
import { counterTotal } from '../counters.js'

/** Each section's top award, and what its six steps are called. */
export const TOP_AWARDS: Record<number, string> = { 1: 'northstaraward', 2: 'seeoneeaward', 3: 'chiefscoutsawardcp', 4: 'queensventurercp', 5: 'canadianroveraward' }
const STEPS: Record<string, string> = { A1: 'Review your progress', B2: 'Outdoor Adventure Skills stages', C3: 'Service hours', D4: 'Plan your project', D5: 'Do your project', D6: 'Review your project' }
/** Service hours are counted toward whichever top award the youth is working on: the most any of them has. */
export const serviceHours = (tally: (requirementId: string) => number) => Math.max(0, ...Object.values(TOP_AWARDS).map((id) => tally(`${id}.C3`)))

/** A youth's standing in their section's top award: its steps in order, with the numbers for the counted ones. */
export function topAward(cat: Catalogue, p: ReturnType<typeof progressOf>, sectionId: number) {
  const b = cat.badges.get(TOP_AWARDS[sectionId] ?? '')
  if (!b) return null
  const steps = (cat.byBadge.get(b.id) ?? []).filter((r) => r.counts && STEPS[r.code]).map((r) => {
    const stages = /^stagescount:(\d+)$/.exec(r.auto_logic)
    const hours = /^tally:(.+)-(\d+(?:\.\d+)?)$/.exec(r.auto_logic)
    return {
      code: r.code, label: STEPS[r.code]!, done: p.requirementDone(r.id),
      ...(stages ? { have: p.stagesComplete(), need: Number(stages[1]) } : hours ? { have: p.tally(hours[1]!), need: Number(hours[2]) } : {}),
    }
  })
  const award = p.awards.get(b.id)
  return { badgeId: b.id, name: b.name, hasImage: b.has_image, complete: p.badgeComplete(b.id), awardedAt: award ? iso(award.at) : null, steps }
}
const iso = (d: Date) => d.toISOString()

/** May see this member (and so their progress): the roster, or one's own family. */
export async function mayViewMember(db: Kysely<Database>, me: Me, id: number) {
  return (seesRoster(me) || (await ownMemberIds(db, me)).has(id)) && !!(await db.selectFrom('member').select('id').where('id', '=', id).executeTakeFirst())
}

export function progressRoutes(db: Kysely<Database>): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const mayView = (me: Me, id: number) => mayViewMember(db, me, id)

    app.get('/api/members/:id/progress', {
      schema: { params: Type.Object({ id: Type.Integer({ minimum: 1 }) }), response: { 200: MemberProgress, 404: Problem } },
    }, async (req, reply) => {
      if (!(await mayView(req.me!, req.params.id))) return reply.code(404).send({ error: 'no such member' })
      const [cat, records] = await Promise.all([loadCatalogue(db), loadRecords(db, req.params.id)])
      const p = progressOf(cat, records)

      const touched = new Set([
        ...[...records.marks, ...records.tallies].map((m) => cat.requirements.get(m.requirement_id)?.badge_id),
        ...records.awards.map((a) => a.badge_id),
      ])
      const skills = new Map<string, { stage: number; started: Set<number> }>()
      for (const b of cat.badges.values()) {
        if (!b.oas_skill || !b.oas_stage) continue
        const s = skills.get(b.oas_skill) ?? { stage: 0, started: new Set<number>() }
        if (p.badgeComplete(b.id)) s.stage = Math.max(s.stage, b.oas_stage)
        else if (touched.has(b.id)) s.started.add(b.oas_stage)
        skills.set(b.oas_skill, s)
      }
      const stageBadge = (skill: string, stage: number) => [...cat.badges.values()].find((b) => b.oas_skill === skill && b.oas_stage === stage)
      const oas = [...skills].filter(([, s]) => s.stage > 0 || s.started.size).sort(([a], [b]) => a.localeCompare(b)).map(([skill, s]) => {
        const next = s.stage < 9 ? stageBadge(skill, s.stage + 1) : undefined
        return { skill, stage: s.stage, next: next ? { badgeId: next.id, stage: s.stage + 1, ...p.count(next.id) } : null }
      })

      const badges = [...touched].filter((id): id is string => !!id && !cat.badges.get(id)?.oas_skill && cat.badges.has(id)).map((id) => {
        const b = cat.badges.get(id)!
        const award = p.awards.get(id)
        return { id, name: b.name, type: b.type, hasImage: b.has_image, complete: p.badgeComplete(id), awardedAt: award ? iso(award.at) : null, ...p.count(id) }
      }).sort((a, b) => Number(a.complete) - Number(b.complete) || a.name.localeCompare(b.name))

      const who = await db.selectFrom('member').select(['kind', 'section_id']).where('id', '=', req.params.id).executeTakeFirst()
      const top = who?.kind === 'youth' ? topAward(cat, p, who.section_id) : null
      return { oas, stages: p.stagesComplete(), serviceHours: serviceHours(p.tally), nights: counterTotal(p.tally, 'nights'), hikes: counterTotal(p.tally, 'hikes'), top, badges: badges.filter((b) => b.id !== top?.badgeId) }
    })

    app.get('/api/members/:id/badges/:badgeId', {
      schema: {
        params: Type.Object({ id: Type.Integer({ minimum: 1 }), badgeId: Type.String({ pattern: '^[a-z0-9_]{1,80}$' }) }),
        response: { 200: MemberBadge, 404: Problem },
      },
    }, async (req, reply) => {
      if (!(await mayView(req.me!, req.params.id))) return reply.code(404).send({ error: 'no such member' })
      const result = await memberBadge(db, req.me!, req.params.id, req.params.badgeId)
      return result ?? reply.code(404).send({ error: 'no such badge' })
    })
  }
}

/** One member's standing in one badge, as the member badge page shows it. */
export async function memberBadge(db: Kysely<Database>, me: Me, memberId: number, badgeId: string) {
  const [cat, records] = await Promise.all([loadCatalogue(db), loadRecords(db, memberId)])
  const b = cat.badges.get(badgeId)
  if (!b) return null
  const p = progressOf(cat, records)
  const texts = new Map((await db.selectFrom('requirement').select(['id', 'text']).where('badge_id', '=', b.id).execute()).map((r) => [r.id, r.text]))
  const award = p.awards.get(b.id)
  // Sign-offs and tally entries that came from an event show it.
  const linked = [...records.marks, ...records.tallies]
  const outings = [...new Set(linked.map((r) => r.st_outing_id).filter((x): x is string => !!x))]
  const eventIds = [...new Set(linked.map((r) => r.event_id).filter((x): x is number => !!x))]
  const rows = outings.length || eventIds.length
    ? await db.selectFrom('event').select(['id', 'st_id', 'title', 'starts_at'])
        .where((eb) => eb.or([...(outings.length ? [eb('st_id', 'in', outings)] : []), ...(eventIds.length ? [eb('id', 'in', eventIds)] : [])])).execute()
    : []
  const shown = (e: { id: number; title: string; starts_at: Date }) => ({ id: e.id, title: e.title, startsAt: iso(e.starts_at) })
  const byOuting = new Map(rows.filter((e) => e.st_id).map((e) => [e.st_id!, shown(e)]))
  const byId = new Map(rows.map((e) => [e.id, shown(e)]))
  // Events still to come that work toward this badge.
  const mine = (cat.byBadge.get(b.id) ?? []).map((r) => r.id)
  const now = new Date()
  const ahead = mine.length ? await db.selectFrom('event').select(['id', 'title', 'starts_at', 'requirement_ids'])
    .where((eb) => eb.or([eb('ends_at', '>', now), eb.and([eb('ends_at', 'is', null), eb('starts_at', '>', now)])])).where('status', '<>', 'cancelled').where('leaders_only', '=', false)
    .where(sql<boolean>`requirement_ids && ${mine}::text[]`).orderBy('starts_at').limit(20).execute() : []
  const eventOf = (r: { st_outing_id?: string | null; event_id?: number | null }) =>
    (r.event_id ? byId.get(r.event_id) : undefined) ?? (r.st_outing_id ? byOuting.get(r.st_outing_id) : undefined) ?? null
  return {
    badge: { id: b.id, name: b.name, shortName: b.short_name, type: b.type, category: '', oasSkill: b.oas_skill, oasStage: b.oas_stage, troopMade: false, hasImage: b.has_image },
    may: { signOff: signsOff(me), markReady: await marksReady(db, me, memberId) },
    complete: p.badgeComplete(b.id),
    award: award ? { at: iso(award.at), recordedBy: award.recorded_by, notes: award.notes, handedOn: award.presented_on ? (typeof award.presented_on === 'string' ? award.presented_on.slice(0, 10) : award.presented_on.toISOString().slice(0, 10)) : null, handedBy: award.presented_by ?? '' } : null,
    requirements: (cat.byBadge.get(b.id) ?? []).map((r) => {
      const mark = p.marks.get(r.id)
      const done = p.requirementDone(r.id)
      const entries = p.tallies.get(r.id) ?? []
      return {
        id: r.id, code: r.code, text: texts.get(r.id) ?? '', counts: r.counts, done,
        how: mark?.state === 'done' ? ('signed' as const) : done ? ('rule' as const) : mark?.state === 'ready' ? ('ready' as const) : mark?.state === 'claimed' ? ('claimed' as const) : null,
        mark: mark ? { at: iso(mark.at), recordedBy: mark.recorded_by, notes: mark.notes, event: eventOf(mark) } : null,
        coming: done ? [] : ahead.filter((e) => e.requirement_ids.includes(r.id)).map(shown),
        tally: entries.length || /^tally:/.test(r.auto_logic)
          ? {
              total: p.tally(r.id),
              entries: entries.map((e) => ({ id: e.id!, kind: e.kind, amount: Number(e.amount), source: e.source ?? 'tracker', at: iso(e.at), recordedBy: e.recorded_by, notes: e.notes, event: eventOf(e) })),
            }
          : null,
      }
    }),
  }
}
