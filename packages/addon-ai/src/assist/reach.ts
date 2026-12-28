/**
 * Where a person's text goes once the hub has it (planning#1520): a model on the operator's own
 * machines (`hub-local`) or an online service (`hub-cloud`).
 *
 * Evaluated on every call from the profile as it is NOW, never stored. The rule is one-sided: only
 * what is positively known to be local is local. A missing provider, an unknown type, an address
 * that does not parse or that the hub cannot place is `hub-cloud`, because the cost of a wrong
 * "local" is a person's text on someone else's server and the cost of a wrong "cloud" is a switch.
 */
import type { AiAssistReach, LlmProfile } from '@dominevo/types'
import { providerTypeOf } from '../catalog/provider-types.js'
import { explicitBaseUrl, httpConnectionFrom } from '../kinds/http-connection.js'

/** Names the hub takes as "on this network" without resolving them. */
const LOCAL_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal', '.localhost'] as const

function ipv4Octets(host: string): readonly number[] | null {
  const parts = host.split('.')
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null
    const value = Number(part)
    if (value > 255) return null
    octets.push(value)
  }
  return octets
}

function isPrivateIpv4(octets: readonly number[]): boolean {
  const [a, b] = octets
  if (a === undefined || b === undefined) return false
  if (a === 127) return true // loopback
  if (a === 10) return true // RFC 1918
  if (a === 172 && b >= 16 && b <= 31) return true // RFC 1918
  if (a === 192 && b === 168) return true // RFC 1918
  if (a === 169 && b === 254) return true // link-local
  return false
}

/** The eight 16-bit groups of an IPv6 literal (no brackets, no zone); `null` = not one. */
function ipv6Groups(literal: string): readonly number[] | null {
  if (!/^[0-9a-f:]+$/.test(literal)) return null
  const halves = literal.split('::')
  if (halves.length > 2) return null
  const parse = (half: string): readonly number[] | null => {
    if (half === '') return []
    const groups: number[] = []
    for (const part of half.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null
      groups.push(Number.parseInt(part, 16))
    }
    return groups
  }
  const head = parse(halves[0] ?? '')
  const tail = halves.length === 2 ? parse(halves[1] ?? '') : []
  if (head === null || tail === null) return null
  if (halves.length === 1) return head.length === 8 ? head : null
  const missing = 8 - head.length - tail.length
  if (missing < 1) return null
  return [...head, ...new Array<number>(missing).fill(0), ...tail]
}

function isPrivateIpv6(groups: readonly number[]): boolean {
  const first = groups[0] ?? 0
  const allZeroBefore = (end: number): boolean => groups.slice(0, end).every((g) => g === 0)
  if (allZeroBefore(7) && groups[7] === 1) return true // ::1
  if ((first & 0xfe00) === 0xfc00) return true // fc00::/7, unique local
  if ((first & 0xffc0) === 0xfe80) return true // fe80::/10, link-local
  // ::ffff:a.b.c.d is that IPv4 address and nothing else: judged as the address it carries.
  if (allZeroBefore(5) && groups[5] === 0xffff) {
    const high = groups[6] ?? 0
    const low = groups[7] ?? 0
    return isPrivateIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff])
  }
  return false
}

/**
 * Whether a base URL is positively on the operator's own network.
 *
 * The host is read from the WHATWG parse, which is what the HTTP client dials: it folds the odd
 * IPv4 spellings (`0x7f.1`, a bare integer) into dotted form, so those are judged as the address
 * they are. Refused outright, whatever the host: credentials in the URL (`http://10.0.0.1@host`
 * reads as a private address and dials `host`), a scheme that is not http(s), and a name with a
 * trailing dot (an absolute name skips the search domain, so a single label is then a public TLD).
 */
export function isLocalBaseUrl(raw: string): boolean {
  // The parser drops tabs and newlines and reads `\` as `/`: an address that needs either is not placed.
  if (/[\s\\]/.test(raw)) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.username !== '' || url.password !== '') return false
  const host = url.hostname.toLowerCase()
  if (host === '') return false
  if (host.startsWith('[') && host.endsWith(']')) {
    const groups = ipv6Groups(host.slice(1, -1))
    return groups !== null && isPrivateIpv6(groups)
  }
  if (host.endsWith('.')) return false
  const octets = ipv4Octets(host)
  if (octets !== null) return isPrivateIpv4(octets)
  // Not an address. Anything that still looks numeric is not a name the hub can place.
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host)) return false
  const labels = host.split('.')
  if (labels.every((label) => /^[0-9]+$/.test(label))) return false
  if (labels.length === 1) return /[a-z]/.test(host) // a single label: this network's own name
  return LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

/** A model a local server only forwards: the tag says the weights are not on the machine. */
function isForwardedModel(model: string): boolean {
  const name = model.trim().toLowerCase()
  return name.endsWith(':cloud') || name.endsWith('-cloud')
}

/**
 * Whether a provider is a service online, whatever model it is asked for. Unknown is online. A
 * server at home that only forwards a model is at home itself: that model's profile is online.
 */
export function isOnlineProvider(
  provider: Pick<LlmProfile, 'providerConfig'> & { readonly providerType: string },
): boolean {
  const spec = providerTypeOf(provider.providerType)
  if (spec === null || spec.cloud) return true
  if (spec.wire === 'node') return !spec.nodeHosted
  // The address the client dials. Unset is not "the type's usual localhost": the client has none.
  const baseUrl = explicitBaseUrl(httpConnectionFrom(provider.providerConfig))
  return baseUrl === null || !isLocalBaseUrl(baseUrl)
}

/**
 * Whether a provider has an account online: it is one, or it is a server at home and one of the
 * `models` it is used for is only forwarded. What that model is sent leaves the house.
 */
export function hasAccountOnline(
  provider: Pick<LlmProfile, 'providerConfig'> & { readonly providerType: string },
  models: readonly string[],
): boolean {
  if (isOnlineProvider(provider)) return true
  return providerTypeOf(provider.providerType)?.wire !== 'node' && models.some(isForwardedModel)
}

/** The reach of a profile; `null` (no profile, or its provider is gone) is `hub-cloud`. */
export function reachOfProfile(profile: LlmProfile | null): AiAssistReach {
  if (profile === null) return 'hub-cloud'
  const spec = providerTypeOf(profile.providerType ?? '')
  if (spec === null || spec.kind !== profile.kind) return 'hub-cloud'
  if (spec.wire !== 'node' && isForwardedModel(profile.model)) return 'hub-cloud'
  const { providerConfig } = profile
  return isOnlineProvider({ providerType: spec.type, providerConfig }) ? 'hub-cloud' : 'hub-local'
}

/** Whether a run the person accepted at `accepted` may go as far as `actual`. */
export function reachWithin(actual: AiAssistReach, accepted: AiAssistReach): boolean {
  return accepted === 'hub-cloud' || actual === 'hub-local'
}
