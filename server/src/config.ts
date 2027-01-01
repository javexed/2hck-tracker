import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
// Settings, all from the environment (the Compose file's env file in production).
export interface Config {
  port: number
  databaseUrl: string
  /** Cloudflare Access: the team's domain, e.g. "yourteam.cloudflareaccess.com". */
  accessTeamDomain: string
  /** Cloudflare Access: the application's audience tag. */
  accessAudience: string
  /** Where the built Vue pages are; served as files when set. */
  webDir: string | undefined
  /**
   * Development only: treat every request as signed in by this address, since
   * there is no Cloudflare in front on a laptop. Refused in production.
   */
  devEmail: string | undefined
  /** Testing: a person with "administer" may see the pages as a stand-in (VIEW_AS=on; always on in development). */
  /** off: messages are held. test: they are written to the test centre and nothing leaves (MESSAGING=test). */
  messaging: 'off' | 'test'
  /** STUDIO_BUTTON=on: this copy shows the button that opens the Studio. For a preview copy; off on the real tracker unless chosen. */
  studioButton?: boolean
  viewAs: boolean
  /** VIEW_AS=readonly: stand-ins can look but not change anything. For an instance with real records. */
  viewAsReadOnly: boolean
  /** The preview copy only: keeps made-up things ready to try (a meeting on now, a camp, a seacan) and offers a reset. */
  demo: boolean
  /**
   * PUBLIC_DEMO=on: a demo anyone may open, with no sign-in in front. Every visitor is the same made-up Scouter in a
   * made-up group, and the IT settings are for looking only. Needs DEMO=on, so never beside real records.
   */
  publicDemo?: boolean
  /** The address families open the tracker at, for links in emails. No trailing slash. */
  publicUrl: string
  /** Key for private details: 32 bytes, base64. */
  dataKey: string
  /** ST_IMPORT=on: IT may bring records over from ScoutsTracker from a page. Needs the image built with the browser. */
  stImport: boolean
  /** Where a copy sits while an import runs. */
  stImportDir: string
  /** Development only: the import "copies" from this folder instead of signing in anywhere. Refused in production. */
  stImportCopyFrom: string | undefined
  /** OCR_URL: where the receipt reader (ocr/) is, when it runs beside the app. Without it, receipts are not read. */
  ocrUrl: string | undefined
  /** MYSCOUTS_IMPORT=on: IT may bring registrations and training over from MyScouts from a page. Needs the image built with the browser. */
  myScoutsImport: boolean
  /** Holds a copy while a run is under way, and the scans kept for review. */
  myScoutsImportDir: string
  /** Development only: a folder of CSV files to stand in for MyScouts. */
  myScoutsCopyFrom: string | undefined
}

/** DEMO=on is refused unless messages go nowhere but the test centre: it must never run on a tracker with real people. */
function demoOn(env: NodeJS.ProcessEnv) {
  if (env.DEMO !== 'on') return false
  if (env.MESSAGING !== 'test') throw new Error('DEMO is for the preview copy only: it needs MESSAGING=test')
  return true
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (name: string) => {
    const value = env[name]
    if (!value) throw new Error(`${name} is not set`)
    return value
  }
  const production = env.NODE_ENV === 'production'
  const publicDemo = env.PUBLIC_DEMO === 'on'
  if (publicDemo && env.DEMO !== 'on') throw new Error('PUBLIC_DEMO needs DEMO=on (and MESSAGING=test): it is for a made-up group only')
  const devEmail = env.DEV_EMAIL || undefined
  if (devEmail && production) throw new Error('DEV_EMAIL is for development only, not production')
  if (env.MYSCOUTS_COPY_FROM && production) throw new Error('MYSCOUTS_COPY_FROM is for development only, not production')
  if (env.ST_IMPORT_COPY_FROM && production) throw new Error('ST_IMPORT_COPY_FROM is for development only, not production')
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: need('DATABASE_URL'),
    accessTeamDomain: devEmail || publicDemo ? (env.ACCESS_TEAM_DOMAIN ?? '') : need('ACCESS_TEAM_DOMAIN'),
    accessAudience: devEmail || publicDemo ? (env.ACCESS_AUD ?? '') : need('ACCESS_AUD'),
    webDir: env.WEB_DIR ? resolve(env.WEB_DIR) : undefined,
    devEmail,
    studioButton: env.STUDIO_BUTTON === 'on',
    messaging: env.MESSAGING === 'test' || (!!devEmail && env.MESSAGING !== 'off') ? 'test' : 'off',
    viewAs: !!devEmail || publicDemo || env.VIEW_AS === 'on' || env.VIEW_AS === 'readonly',
    viewAsReadOnly: env.VIEW_AS === 'readonly',
    demo: demoOn(env),
    publicDemo,
    publicUrl: (env.PUBLIC_URL || env.TRACKER_URL || '').replace(/\/+$/, ''),
    dataKey: need('DATA_KEY'),
    stImport: env.ST_IMPORT === 'on',
    stImportDir: resolve(env.ST_IMPORT_DIR || join(tmpdir(), 'tracker-scoutstracker-copy')),
    stImportCopyFrom: env.ST_IMPORT_COPY_FROM || undefined,
    ocrUrl: env.OCR_URL || undefined,
    myScoutsImport: env.MYSCOUTS_IMPORT === 'on',
    myScoutsImportDir: resolve(env.MYSCOUTS_IMPORT_DIR || join(tmpdir(), 'tracker-myscouts')),
    myScoutsCopyFrom: env.MYSCOUTS_COPY_FROM || undefined,
  }
}
