/**
 * ONVIF request authentication: WS-Security UsernameToken (digest or text), HTTP Basic and
 * HTTP Digest. A request that names a user but fails is `denied`; one that names nobody is a
 * `challenge` (HTTP 401 with the schemes we accept).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { valueOf } from './soap.js'

export type AuthVerdict = 'ok' | 'denied' | 'challenge'

export interface Credentials {
  readonly username: string
  readonly password: string
}

const NONCE_TTL_MS = 300_000
const MAX_NONCES = 1000
const REALM = 'ONVIF'

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function md5(text: string): string {
  return createHash('md5').update(text).digest('hex')
}

function parseDigest(header: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const m of header.replace(/^Digest\s+/i, '').matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) {
    const key = m[1]
    if (key !== undefined) out[key] = m[2] ?? m[3] ?? ''
  }
  return out
}

export class Authenticator {
  private readonly nonces = new Map<string, number>()

  constructor(private readonly credentials: Credentials) {}

  /** The `WWW-Authenticate` header values of a 401. */
  challengeHeaders(): string[] {
    const nonce = randomBytes(16).toString('hex')
    if (this.nonces.size >= MAX_NONCES) {
      const oldest = this.nonces.keys().next().value
      if (oldest !== undefined) this.nonces.delete(oldest)
    }
    this.nonces.set(nonce, Date.now() + NONCE_TTL_MS)
    return [`Digest realm="${REALM}", qop="auth", nonce="${nonce}"`, `Basic realm="${REALM}"`]
  }

  verify(input: {
    readonly method: string
    readonly body: string
    readonly authorization: string | undefined
  }): AuthVerdict {
    const { username, password } = this.credentials
    if (username.length === 0) return 'ok'

    const wsUser = valueOf(input.body, 'Username')
    if (wsUser !== null) return this.verifyWsSecurity(input.body, wsUser)

    const header = input.authorization
    if (header === undefined) return 'challenge'
    if (/^Basic\s/i.test(header)) {
      const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8')
      const colon = decoded.indexOf(':')
      if (colon < 0) return 'denied'
      const ok =
        safeEqual(decoded.slice(0, colon), username) &&
        safeEqual(decoded.slice(colon + 1), password)
      return ok ? 'ok' : 'denied'
    }
    if (/^Digest\s/i.test(header)) return this.verifyDigest(input.method, parseDigest(header))
    return 'denied'
  }

  private verifyWsSecurity(body: string, wsUser: string): AuthVerdict {
    const { username, password } = this.credentials
    if (!safeEqual(wsUser, username)) return 'denied'
    const sent = valueOf(body, 'Password') ?? ''
    const nonce = valueOf(body, 'Nonce')
    const created = valueOf(body, 'Created')
    if (nonce !== null && created !== null) {
      const digest = createHash('sha1')
        .update(Buffer.from(nonce, 'base64'))
        .update(created)
        .update(password)
        .digest('base64')
      if (safeEqual(sent, digest)) return 'ok'
    }
    return sent.length > 0 && safeEqual(sent, password) ? 'ok' : 'denied'
  }

  private verifyDigest(method: string, p: Readonly<Record<string, string>>): AuthVerdict {
    const { username, password } = this.credentials
    const nonce = p['nonce']
    const expiry = nonce === undefined ? undefined : this.nonces.get(nonce)
    if (nonce === undefined || expiry === undefined || expiry < Date.now()) return 'challenge'
    if (!safeEqual(p['username'] ?? '', username)) return 'denied'
    const ha1 = md5(`${username}:${p['realm'] ?? REALM}:${password}`)
    const ha2 = md5(`${method}:${p['uri'] ?? '/'}`)
    const expected =
      p['qop'] === 'auth'
        ? md5(`${ha1}:${nonce}:${p['nc'] ?? ''}:${p['cnonce'] ?? ''}:auth:${ha2}`)
        : md5(`${ha1}:${nonce}:${ha2}`)
    if (!safeEqual(p['response'] ?? '', expected)) return 'denied'
    return 'ok'
  }
}
