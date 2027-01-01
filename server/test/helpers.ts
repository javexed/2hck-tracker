// A fresh database per test file, an app wired to it, and tokens signed by a
// key made here standing in for Cloudflare Access.
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from 'jose'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import type { Kysely } from 'kysely'
import type { Permission } from 'shared'
import { connect, type Database } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { accessVerifier } from '../src/access.js'
import { buildApp } from '../src/app.js'
import { sealer } from '../src/crypto.js'
import type { Importer } from '../src/routes/stimport.js'
import type { MsImporter } from '../src/routes/msimport.js'
import type { PushSend } from '../src/push.js'

const ADMIN = process.env.TEST_DATABASE_URL ?? 'postgres://tracker:tracker-dev@127.0.0.1:5433/tracker'
export const TEAM = 'test-team.cloudflareaccess.com'
export const AUD = 'test-audience'

export async function setup(name: string, opts: { demo?: boolean; publicDemo?: boolean; viewAs?: boolean; viewAsReadOnly?: boolean; messaging?: 'off' | 'test'; fetch?: typeof fetch; ocrUrl?: string; importer?: Importer; msImporter?: MsImporter; pushSend?: PushSend } = {}) {
  const admin = new pg.Client({ connectionString: ADMIN })
  await admin.connect()
  await admin.query(`drop database if exists tracker_test_${name} with (force)`)
  await admin.query(`create database tracker_test_${name}`)
  await admin.end()
  const db: Kysely<Database> = connect(ADMIN.replace(/\/[^/]*$/, `/tracker_test_${name}`))
  await migrate(db)

  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }
  const sign = (claims: Record<string, unknown>, opts: { aud?: string; iss?: string; exp?: string } = {}) =>
    new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(opts.iss ?? `https://${TEAM}`).setAudience(opts.aud ?? AUD).setIssuedAt().setExpirationTime(opts.exp ?? '5m').sign(privateKey)
  const key = randomBytes(32).toString('base64')
  const config = { demo: !!opts.demo, publicDemo: !!opts.publicDemo, ocrUrl: opts.ocrUrl, port: 0, databaseUrl: '', accessTeamDomain: TEAM, accessAudience: AUD, webDir: undefined, devEmail: undefined, publicUrl: 'https://tracker.example.com', messaging: opts.messaging ?? ('off' as const), viewAs: opts.viewAs ?? false, viewAsReadOnly: opts.viewAsReadOnly ?? false, dataKey: key, stImport: false, stImportDir: '', stImportCopyFrom: undefined, myScoutsImport: false, myScoutsImportDir: '', myScoutsCopyFrom: undefined }
  const seal = sealer(key)
  const app = await buildApp({ config, db, verify: accessVerifier(TEAM, AUD, createLocalJWKSet({ keys: [jwk] })), sealer: seal, ...(opts.pushSend ? { pushSend: opts.pushSend } : {}), ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.importer ? { importer: opts.importer } : {}), ...(opts.msImporter ? { msImporter: opts.msImporter } : {}) })

  async function person(email: string, role: 'leader' | 'parent' | 'youth' | 'commissioner' | 'committee', permissions: Permission[] = []) {
    const p = await db.insertInto('person').values({ email, name: email.split('@')[0]!, role }).returning('id').executeTakeFirstOrThrow()
    // A leader in the tests is a Senior Scouter unless made a plain one with scouter().
    if (role === 'leader' && !permissions.includes('senior')) permissions = [...permissions, 'senior']
    if (permissions.length) await db.insertInto('permission').values(permissions.map((permission) => ({ person_id: p.id, permission }))).execute()
    return p.id
  }

  /** A request as someone signed in through Access. */
  async function as(email: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) {
    return app.inject({ method, url, headers: { 'cf-access-jwt-assertion': await sign({ email }), ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) })
  }

  async function close() {
    await app.close()
    await db.destroy()
  }

  return { app, db, sign, seal, person, as, close }
}
