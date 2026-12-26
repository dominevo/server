/**
 * The headers a proxy leaves on a request it relays, and what they claim.
 *
 * Presence and value are two different facts. PRESENCE is believed from anyone:
 * a browser or an app at home sends none of these, so one of them means "this
 * request came through something" (`hasForwardingHeader`). The VALUE is a plain
 * claim; who may be believed about it is decided in `client-address.ts`.
 *
 * Shared by the hub and the agent page, so "was this relayed?" has one answer.
 */
import { isIP } from 'node:net'
import { normalizeIp } from '@dominevo/server/system'

export type RequestHeaders = Readonly<Record<string, string | string[] | undefined>>

/** Besides every `x-forwarded-*`. Names as Node delivers them (lower case). */
const FORWARDING_HEADERS: ReadonlySet<string> = new Set([
  'forwarded',
  'via',
  'x-real-ip',
  'x-client-ip',
  'x-cluster-client-ip',
  'x-original-forwarded-for',
  'true-client-ip',
  'cf-connecting-ip',
  'cf-connecting-ipv6',
  'cf-ray',
])

/** True when any header says the request was relayed, whatever the header claims. */
export function hasForwardingHeader(headers: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(headers).some(
    (name) =>
      headers[name] !== undefined &&
      (name.startsWith('x-forwarded-') || FORWARDING_HEADERS.has(name)),
  )
}

/** The entries of a list header, left to right (repeated headers are one list). */
export function headerList(headers: RequestHeaders, name: string): readonly string[] {
  const raw = headers[name]
  if (raw === undefined) return []
  return (Array.isArray(raw) ? raw : [raw])
    .join(',')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

/** The address in one hop: `1.2.3.4`, `1.2.3.4:5678`, `[2001:db8::1]:5678`, quoted or not. */
export function hopAddress(hop: string): string | null {
  const text = hop.replace(/"/g, '').trim()
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(text)
  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(text)
  const ip = normalizeIp(bracketed?.[1] ?? v4WithPort?.[1] ?? text)
  return isIP(ip) === 0 ? null : ip
}

/** In order of preference: only the first one present is read. */
const CLAIM_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip'] as const

/**
 * Who the nearest proxy says it received the request from, as written: the LAST
 * entry of the first claim header present. `null` when there is none.
 */
export function readForwardedClaim(headers: RequestHeaders): string | null {
  for (const name of CLAIM_HEADERS) {
    const last = headerList(headers, name).at(-1)
    if (last === undefined) continue
    return name === 'forwarded' ? (/(?:^|;)\s*for=([^;]+)/i.exec(last)?.[1] ?? '') : last
  }
  return null
}
