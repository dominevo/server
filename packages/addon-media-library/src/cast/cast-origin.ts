import { type HubAddressBook, isPlausibleLan } from '@dominevo/types'

export type CastOriginResult =
  | { readonly ok: true; readonly origin: string }
  | { readonly ok: false; readonly reason: 'no-lan-origin' }

const REFUSED: CastOriginResult = { ok: false, reason: 'no-lan-origin' }

function parse(origin: string): URL | null {
  try {
    return new URL(origin)
  } catch {
    return null
  }
}

function bareHost(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

function isPrivateHost(host: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host)
  if (v4?.[1] !== undefined && v4[2] !== undefined) {
    const a = Number(v4[1])
    const b = Number(v4[2])
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    )
  }
  if (host.includes(':'))
    return /^f[cd][0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)
  return host.endsWith('.local')
}

/**
 * The origin a Cast receiver fetches library media from: an `http://` listener of the hub on a
 * LAN address, preferring the `internal` role's host. HTTPS is never chosen — the receiver
 * rejects the hub's private certificate. A host the address book lists as a row is judged by that
 * row, by the address book's own rule (`isPlausibleLan`: a LAN kind the book calls plausible; a custom,
 * public or implausible row is not LAN); a host no row names falls back to the
 * address shape (RFC1918, link-local, IPv6 ULA, `.local`). The result has no trailing slash.
 */
export function resolveCastOrigin(book: HubAddressBook): CastOriginResult {
  const lanRowHosts = new Set<string>()
  const otherRowHosts = new Set<string>()
  for (const row of book.rows) {
    const url = parse(row.baseUrl)
    if (url === null) continue
    const host = bareHost(url.hostname)
    if (isPlausibleLan(row)) lanRowHosts.add(host)
    else otherRowHosts.add(host)
  }
  const isLan = (host: string): boolean =>
    lanRowHosts.has(host) || (!otherRowHosts.has(host) && isPrivateHost(host))

  const candidates: { readonly host: string; readonly origin: string }[] = []
  for (const raw of book.listenerOrigins ?? []) {
    const url = parse(raw)
    if (url === null || url.protocol !== 'http:') continue
    const host = bareHost(url.hostname)
    if (isLan(host)) candidates.push({ host, origin: url.origin })
  }

  const internal = book.roles.internal.resolved
  const internalUrl = internal === null ? null : parse(internal)
  const internalHost = internalUrl === null ? null : bareHost(internalUrl.hostname)
  const preferred = candidates.find((c) => c.host === internalHost)
  const chosen = preferred ?? candidates[0]
  return chosen === undefined ? REFUSED : { ok: true, origin: chosen.origin }
}
