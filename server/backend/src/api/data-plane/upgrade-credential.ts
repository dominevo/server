/**
 * Which credential of an addon socket upgrade counts, by where the page came from (planning#1368).
 *
 * | Origin | What counts |
 * |---|---|
 * | `null` (a page from a file, a sandboxed frame) | a ticket |
 * | the hub's own address | a ticket, an `Authorization` header, the session cookie |
 * | another origin the hub lists | a ticket; on a `mediaReach` plane nothing else |
 * | none (not a browser) | a ticket, an `Authorization` header; the cookie not on a `mediaReach` plane |
 *
 * A ticket that is present is always the credential, so a bad one is never covered by a cookie.
 */
import type { IncomingMessage } from 'node:http'
import { SESSION_COOKIE } from '../../auth/session-cookie.js'
import { type CorsVerdict, OPAQUE_ORIGIN } from '../cors/cors-policy.js'

function cookieValue(header: string | undefined, name: string): string | null {
  if (header === undefined) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue
    const raw = part.slice(eq + 1).trim()
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return null
}

/** The bearer this upgrade may use instead of a ticket, `null` when none counts. */
export function upgradeBearerOf(
  request: Pick<IncomingMessage, 'headers'>,
  verdict: CorsVerdict,
  mediaReach: boolean,
): string | null {
  const { authorization, cookie } = request.headers
  if (verdict.kind === 'denied') return null
  if (verdict.kind === 'allowed' && verdict.origin === OPAQUE_ORIGIN) return null
  const otherOrigin = verdict.kind === 'allowed' && verdict.reason === 'listed'
  if (mediaReach && otherOrigin) return null
  if (authorization !== undefined && authorization.length > 0) {
    return authorization.replace('Bearer ', '')
  }
  if (mediaReach && verdict.kind === 'no-origin') return null
  return cookieValue(cookie, SESSION_COOKIE)
}
