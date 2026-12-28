// The badge catalogue from a ScoutsTracker copy (tables.json: MetaData,
// Requirements, Images). Canadian Path only: the classic program's badges
// (programs '0') are retired and nobody in the troop has progress in them.
// Upserts on ScoutsTracker's ids; badges no longer in the copy are left alone.
import { readdir, readFile } from 'node:fs/promises'
import { sql, type Kysely, type Transaction } from 'kysely'
import type { Database } from '../db.js'

interface StBadge {
  badgeid: string; name: string; shortname?: string; type: string; category?: string; programs?: string | null
  isawardable?: string; isproject?: string; requirements?: string; purpose?: string; notes?: string; resources?: string; sdgs?: string[] | null
  inventoryid?: string; hasvariants?: boolean
}
interface StRequirement {
  badgeid: string; requirementid: string; requirement: string; description?: string; synopsis?: string | null
  weight?: number | string; subreqlogic?: string; autocompletion?: string; extra?: { tree?: { ancestorids?: string[]; areaids?: string[] } } | null
}

const rows = <T>(table: unknown): T[] => (Array.isArray(table) ? table : Object.values((table ?? {}) as Record<string, T>)) as T[]
const yes = (v: unknown) => v === true || v === 'True' || v === 'true'

/** Requirement codes in reading order: 2 before 10, A1 before A1a before A2. */
export function codeOrder(a: string, b: string) {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
}

/** 'campingskills3' → ['Camping Skills', 3]; from the name, which reads 'Camping Skills 3'. */
export function oasStage(b: StBadge): [string, number] | [null, null] {
  if (b.type !== 'Staged') return [null, null]
  const m = /^(.*\S)\s+([1-9])$/.exec(b.name.trim())
  return m && /skills\d$/.test(b.badgeid) ? [m[1]!, Number(m[2])] : [null, null]
}

function image(data: unknown): { image: Buffer; image_type: string } | { image: null; image_type: null } {
  const m = typeof data === 'string' ? /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/s.exec(data) : null
  return m ? { image: Buffer.from(m[2]!, 'base64'), image_type: m[1]! } : { image: null, image_type: null }
}

/**
 * A badge's picture in ScoutsTracker's Images table: filed under its shop item
 * when it has one, under "<id>_1" when it has variants, otherwise under its own
 * id; a troop's SDG project shows its first goal's picture.
 */
function pictureOf(b: StBadge, images: Record<string, unknown>): unknown {
  const keys = [b.inventoryid, b.badgeid, `${b.badgeid}_1`, ...(Array.isArray(b.sdgs) ? b.sdgs : [])]
  for (const k of keys) if (k && images[k]) return images[k]
  return undefined
}

/**
 * Pictures kept as files beside the copy, in "<folder>/badge-images/<badge id>.png"
 * (or .gif, .jpg), for badges whose picture is not in the Images table. Added to the
 * tables' Images; what is already there wins.
 */
export async function addPictureFiles(tables: Record<string, unknown>, folder: string) {
  const dir = `${folder}/badge-images`
  const names = await readdir(dir).catch(() => [] as string[])
  const images = { ...((tables.Images ?? {}) as Record<string, unknown>) }
  const TYPES: Record<string, string> = { png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
  for (const name of names) {
    const m = /^([a-z0-9_]+)\.(png|gif|jpe?g|webp)$/i.exec(name)
    if (!m || images[m[1]!]) continue
    images[m[1]!] = `data:${TYPES[m[2]!.toLowerCase()]};base64,${(await readFile(`${dir}/${name}`)).toString('base64')}`
  }
  tables.Images = images
}

/** With a section: the badges in this copy are marked as that section's too (a shared badge collects each section it is in). */
export async function importCatalogue(db: Kysely<Database> | Transaction<Database>, tables: Record<string, unknown>, sectionId = 3) {
  const badges = rows<StBadge>(tables.MetaData).filter((b) => b?.badgeid && b.programs !== '0')
  const keep = new Set(badges.map((b) => b.badgeid))
  const images = (tables.Images ?? {}) as Record<string, unknown>
  const report = { badges: 0, requirements: 0, images: 0 }

  for (const b of badges) {
    const [skill, stage] = oasStage(b)
    const values = {
      id: b.badgeid,
      name: b.name.trim(),
      short_name: (b.shortname || b.name).trim(),
      type: b.type,
      category: b.category ?? '',
      oas_skill: skill,
      oas_stage: stage,
      troop_made: b.type === 'SDG Project' || yes(b.isproject),
      awardable: b.isawardable === undefined ? true : yes(b.isawardable),
      logic: b.requirements ?? '',
      purpose: b.purpose ?? '',
      notes: b.notes ?? '',
      resources: b.resources ?? '',
      sdgs: Array.isArray(b.sdgs) ? b.sdgs : [],
      ...image(pictureOf(b, images)),
    }
    const { id: _id, ...update } = values
    await db.insertInto('badge').values({ ...values, sections: [sectionId] }).onConflict((oc) => oc.column('id').doUpdateSet({ ...update, updated_at: new Date() })).execute()
    await sql`update badge set sections = array(select distinct unnest(sections || ${sectionId}::integer) order by 1) where id = ${values.id} and not sections @> array[${sectionId}::integer]`.execute(db)
    report.badges++
    if (values.image) report.images++
  }

  const byBadge = new Map<string, StRequirement[]>()
  for (const r of rows<StRequirement>(tables.Requirements)) {
    if (!r?.requirementid || !keep.has(r.badgeid)) continue
    byBadge.set(r.badgeid, [...(byBadge.get(r.badgeid) ?? []), r])
  }
  for (const [badgeId, reqs] of byBadge) {
    reqs.sort((a, b) => codeOrder(String(a.requirement), String(b.requirement)))
    const ids = reqs.map((r) => r.requirementid)
    await db.deleteFrom('requirement').where('badge_id', '=', badgeId).where('id', 'not in', ids).execute()
    for (const [i, r] of reqs.entries()) {
      const [text, ...rest] = (r.description ?? '').split('<detail>')
      const values = {
        id: r.requirementid,
        badge_id: badgeId,
        code: String(r.requirement),
        position: i,
        text: (text ?? '').trim(),
        detail: rest.join('\n').trim(),
        synopsis: (r.synopsis ?? '').trim(),
        counts: Number(r.weight ?? 100) > 0,
        sub_logic: r.subreqlogic ?? '',
        auto_logic: r.autocompletion ?? '',
        areas: r.extra?.tree?.areaids ?? [],
        follows: r.extra?.tree?.ancestorids ?? [],
      }
      const { id: _id, ...update } = values
      await db.insertInto('requirement').values(values).onConflict((oc) => oc.column('id').doUpdateSet(update)).execute()
      report.requirements++
    }
  }
  return report
}
