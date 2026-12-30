import { resolve } from 'node:path'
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
  viewAs: boolean
  /** VIEW_AS=readonly: stand-ins can look but not change anything. For an instance with real records. */
  viewAsReadOnly: boolean
  /** The address families open the tracker at, for links in emails. No trailing slash. */
  publicUrl: string
  /** Key for private details: 32 bytes, base64. */
  dataKey: string
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (name: string) => {
    const value = env[name]
    if (!value) throw new Error(`${name} is not set`)
    return value
  }
  const production = env.NODE_ENV === 'production'
  const devEmail = env.DEV_EMAIL || undefined
  if (devEmail && production) throw new Error('DEV_EMAIL is for development only, not production')
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: need('DATABASE_URL'),
    accessTeamDomain: devEmail ? (env.ACCESS_TEAM_DOMAIN ?? '') : need('ACCESS_TEAM_DOMAIN'),
    accessAudience: devEmail ? (env.ACCESS_AUD ?? '') : need('ACCESS_AUD'),
    webDir: env.WEB_DIR ? resolve(env.WEB_DIR) : undefined,
    devEmail,
    messaging: env.MESSAGING === 'test' || (!!devEmail && env.MESSAGING !== 'off') ? 'test' : 'off',
    viewAs: !!devEmail || env.VIEW_AS === 'on' || env.VIEW_AS === 'readonly',
    viewAsReadOnly: env.VIEW_AS === 'readonly',
    publicUrl: (env.PUBLIC_URL || env.TRACKER_URL || '').replace(/\/+$/, ''),
    dataKey: need('DATA_KEY'),
  }
}
