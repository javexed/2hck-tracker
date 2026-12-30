// The change log (who did what, when) and the whole-group export.
// The change log is read by IT, those who manage the roster, the commissioner and the committee.
// The export is IT's, as themselves: every table as a CSV in one ZIP. Secrets and pictures are left out;
// health and contact details are in it only for someone who may see them.
import type { FastifyPluginAsync } from 'fastify'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import { Type } from 'typebox'
import { sql, type Kysely } from 'kysely'
import { approves, ChangeLog, Problem, type Me } from 'shared'
import type { Database } from '../db.js'
import type { Sealer } from '../crypto.js'
import { audit, editsRoster, has } from '../rules.js'
import { csv, zip } from '../zip.js'

/** Never in an export: keys, passwords, sign-ins, and the queues that are only plumbing. */
const LEFT_OUT = new Set(['schema_migration', 'sending_setting', 'sending_plan', 'push_key', 'push_subscription', 'push_queue', 'myscouts_login', 'wire', 'sms_ask'])
/** Sealed columns that someone who sees private details gets in the clear. Every other binary column is left out. */
const SEALED: Record<string, string[]> = { member: ['private_details'], consent_form: ['details'], member_note: ['body'], waitlist: ['contact'], contact_preference: ['phone'] }

export function adminRoutes(db: Kysely<Database>, sealer: Sealer): FastifyPluginAsync {
  return async (fastify) => {
    const app = fastify.withTypeProvider<TypeBoxTypeProvider>()
    const no = { error: 'not allowed' }
    const readsLog = (me: Me) => has(me, 'it') || editsRoster(me) || approves(me.role)

    app.get('/api/changelog', {
      schema: { querystring: Type.Object({ before: Type.Optional(Type.Integer({ minimum: 1 })), q: Type.Optional(Type.String({ maxLength: 80 })), views: Type.Optional(Type.Boolean()) }), response: { 200: ChangeLog, 403: Problem } },
    }, async (req, reply) => {
      if (!readsLog(req.me!)) return reply.code(403).send(no)
      const { before, q, views } = req.query
      let query = db.selectFrom('audit').leftJoin('person', 'person.id', 'audit.person_id').select(['audit.id', 'audit.at', 'audit.action', 'audit.detail', 'person.name'])
      if (before) query = query.where('audit.id', '<', before)
      // Looking is logged too; it is left out unless asked for, so that changes are not buried.
      if (!views) query = query.where('audit.action', 'not in', ['private details viewed', 'looked as a stand-in'])
      const word = q?.trim()
      if (word) query = query.where((eb) => eb.or([eb('audit.action', 'ilike', `%${word}%`), eb('person.name', 'ilike', `%${word}%`)]))
      const rows = await query.orderBy('audit.id', 'desc').limit(101).execute()
      const page = rows.slice(0, 100)
      // Whom or what it was about, by name.
      const d = (r: (typeof page)[number]) => (r.detail && typeof r.detail === 'object' ? (r.detail as Record<string, unknown>) : {})
      const ids = (key: string) => [...new Set(page.map((r) => d(r)[key]).filter((v): v is number => typeof v === 'number'))]
      const members = ids('member').length ? await db.selectFrom('member').select(['id', 'first_name', 'last_name']).where('id', 'in', ids('member')).execute() : []
      const events = ids('event').length ? await db.selectFrom('event').select(['id', 'title']).where('id', 'in', ids('event')).execute() : []
      const memberOf = new Map(members.map((m) => [m.id, `${m.first_name} ${m.last_name}`.trim()]))
      const eventOf = new Map(events.map((e) => [e.id, e.title]))
      return {
        entries: page.map((r) => {
          const detail = d(r)
          const about = [typeof detail.member === 'number' ? memberOf.get(detail.member) : undefined, typeof detail.event === 'number' ? eventOf.get(detail.event) : undefined].filter((x): x is string => !!x).join(' · ')
          const rest = Object.entries(detail).filter(([k, v]) => !(k === 'member' && memberOf.has(v as number)) && !(k === 'event' && eventOf.has(v as number)) && v !== '' && v !== null)
          return { id: r.id, at: r.at.toISOString(), who: r.name ?? 'The tracker', action: r.action, about, detail: rest.map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(', ').slice(0, 300) }
        }),
        more: rows.length > 100,
      }
    })

    app.get('/api/it/export.zip', async (req, reply) => {
      const me = req.me!
      if (!has(me, 'it') || me.id !== req.realMe?.id) return reply.code(403).send(no)
      const withPrivate = has(me, 'private')
      const tables = (await sql<{ table_name: string }>`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`.execute(db)).rows.map((r) => r.table_name).filter((t) => !LEFT_OUT.has(t))
      const columns = (await sql<{ table_name: string; column_name: string; data_type: string }>`select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`.execute(db)).rows
      const files: { name: string; text: string }[] = []
      const left: string[] = []
      for (const table of tables) {
        const cols = columns.filter((c) => c.table_name === table)
        const opened = withPrivate ? (SEALED[table] ?? []) : []
        const plain = cols.filter((c) => c.data_type !== 'bytea').map((c) => c.column_name)
        const dropped = cols.filter((c) => c.data_type === 'bytea' && !opened.includes(c.column_name)).map((c) => c.column_name)
        if (dropped.length) left.push(`${table}: ${dropped.join(', ')}`)
        const pick = [...plain, ...opened]
        if (!pick.length) continue
        const rows = (await sql<Record<string, unknown>>`select ${sql.join(pick.map((c) => sql.ref(c)))} from ${sql.table(table)} order by 1`.execute(db)).rows
        for (const r of rows) for (const c of opened) if (Buffer.isBuffer(r[c])) { try { r[c] = sealer.open<unknown>(r[c] as Buffer) } catch { r[c] = '' } }
        files.push({ name: `${table}.csv`, text: csv(pick, rows) })
      }
      const now = new Date()
      files.unshift({ name: 'README.txt', text: [
        `Export of the tracker's records, ${now.toISOString()}, by ${me.name}.`,
        'One CSV file for each table; the first line names the columns. Dates and times are in UTC.',
        withPrivate ? 'Health and contact details ARE in this export (members, permission forms, notes, the waiting list). Keep it as carefully as the tracker keeps them.' : 'Health and contact details are NOT in this export: it was made by someone who does not see them.',
        'Left out: passwords and keys for sending and sign-ins, the sending queues, and pictures and uploaded files.',
        ...(left.length ? ['Columns left out:', ...left.map((l) => `  ${l}`)] : []),
      ].join('\r\n') + '\r\n' })
      await audit(db, me, 'whole-group export downloaded', { tables: files.length - 1, private: withPrivate })
      return reply.type('application/zip').header('content-disposition', `attachment; filename="tracker-export-${now.toISOString().slice(0, 10)}.zip"`).header('cache-control', 'no-store').send(zip(files, now))
    })
  }
}
