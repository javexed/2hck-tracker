// Cloudflare Access signs every request it lets through with a JWT in the
// Cf-Access-Jwt-Assertion header. The sign-in is checked here, on every
// request: the token's signature against the team's published keys, its
// issuer, its audience and its expiry. Only then is its email trusted.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

export type Verifier = (token: string) => Promise<string>

export function accessVerifier(teamDomain: string, audience: string, keys?: JWTVerifyGetKey): Verifier {
  const issuer = `https://${teamDomain}`
  const getKey = keys ?? createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`))
  return async (token) => {
    const { payload } = await jwtVerify(token, getKey, { issuer, audience })
    if (typeof payload.email !== 'string' || !payload.email) throw new Error('the sign-in carries no email address')
    return payload.email.toLowerCase()
  }
}
