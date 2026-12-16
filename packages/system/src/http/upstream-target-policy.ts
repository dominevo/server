/**
 * Which addresses an addon's upstream proxy (`ctx.dataPlane.proxy`) may reach.
 *
 * The target is operator-configured, so it is untrusted input to the hub's host:
 * the policy RESOLVES the hostname, judges EVERY resolved address, and returns
 * the one address the caller must connect to (DNS-rebinding safe — the name is
 * never resolved a second time).
 *
 * Always refused: link-local (169.254/16, fe80::/10), unspecified (0.0.0.0/8,
 * ::), the cloud metadata addresses (169.254.169.254, fd00:ec2::254) and
 * multicast. Loopback is refused unless the addon opted in with
 * `allowLoopback`. Private LAN ranges are allowed (homelab backends).
 */
import { BlockList, isIP } from 'node:net'
import { lookup } from 'node:dns/promises'

export type TargetRefusalReason =
  | 'invalid-url'
  | 'unsupported-protocol'
  | 'loopback'
  | 'link-local'
  | 'unspecified'
  | 'metadata'
  | 'multicast'
  | 'private'
  | 'unresolvable'

export type AddressClass =
  | 'allowed'
  | Exclude<
      TargetRefusalReason,
      'invalid-url' | 'unsupported-protocol' | 'unresolvable' | 'private'
    >

const lists: ReadonlyArray<readonly [AddressClass, BlockList]> = (() => {
  const make = (build: (l: BlockList) => void): BlockList => {
    const l = new BlockList()
    build(l)
    return l
  }
  // Order matters: metadata is judged before link-local so it is named as such.
  return [
    [
      'metadata',
      make((l) => {
        l.addAddress('169.254.169.254', 'ipv4')
        l.addAddress('fd00:ec2::254', 'ipv6')
      }),
    ],
    [
      'loopback',
      make((l) => {
        l.addSubnet('127.0.0.0', 8, 'ipv4')
        l.addAddress('::1', 'ipv6')
      }),
    ],
    [
      'link-local',
      make((l) => {
        l.addSubnet('169.254.0.0', 16, 'ipv4')
        l.addSubnet('fe80::', 10, 'ipv6')
      }),
    ],
    [
      'unspecified',
      make((l) => {
        l.addSubnet('0.0.0.0', 8, 'ipv4')
        l.addAddress('::', 'ipv6')
      }),
    ],
    [
      'multicast',
      make((l) => {
        l.addSubnet('224.0.0.0', 4, 'ipv4')
        l.addSubnet('ff00::', 8, 'ipv6')
      }),
    ],
  ]
})()

/**
 * The private and shared ranges a caller that fetches a stranger's URL refuses on top of the
 * always-refused classes: RFC 1918, the carrier-grade NAT block (100.64/10), unique-local v6, and the 6to4 (2002::/16)
 * and Teredo (2001::/32) tunnel prefixes.
 * Off by default: an operator-configured homelab backend legitimately lives in them.
 */
const privateList = (() => {
  const l = new BlockList()
  l.addSubnet('10.0.0.0', 8, 'ipv4')
  l.addSubnet('172.16.0.0', 12, 'ipv4')
  l.addSubnet('192.168.0.0', 16, 'ipv4')
  l.addSubnet('100.64.0.0', 10, 'ipv4')
  l.addSubnet('fc00::', 7, 'ipv6')
  // 6to4 and Teredo carry an IPv4 address inside, which a relay on the path would connect to.
  l.addSubnet('2002::', 16, 'ipv6')
  l.addSubnet('2001::', 32, 'ipv6')
  return l
})()

/** Whether a literal address (v4-mapped, NAT64 and v4-compatible v6 unwrapped) is private or shared. */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 6) {
    const embedded = embeddedIpv4(address)
    if (embedded !== null) return isPrivateAddress(embedded)
  }
  return privateList.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')
}

/** The 8 groups of an IPv6 literal, or null. Handles `::` and an embedded IPv4 tail. */
function ipv6Groups(address: string): readonly number[] | null {
  const bare = address.split('%')[0] ?? address
  let text = bare
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (tail?.[1] !== undefined) {
    const o = tail[1].split('.').map(Number)
    if (o.length !== 4 || o.some((n) => n > 255)) return null
    const hi = ((o[0] ?? 0) << 8) | (o[1] ?? 0)
    const lo = ((o[2] ?? 0) << 8) | (o[3] ?? 0)
    text = `${text.slice(0, text.length - tail[1].length)}${hi.toString(16)}:${lo.toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const parse = (part: string): number[] =>
    part === '' ? [] : part.split(':').map((g) => Number.parseInt(g, 16))
  const head = parse(halves[0] ?? '')
  const rest = halves.length === 2 ? parse(halves[1] ?? '') : []
  if (halves.length === 1) return head.length === 8 ? head : null
  const fill = 8 - head.length - rest.length
  if (fill < 0) return null
  const groups = [...head, ...Array<number>(fill).fill(0), ...rest]
  return groups.some((g) => Number.isNaN(g)) ? null : groups
}

/** The IPv4 address embedded in a NAT64 (`64:ff9b::/96`) or v4-compatible
 *  (`::a.b.c.d`) IPv6 address, which a translator or a stack would connect to. */
function embeddedIpv4(address: string): string | null {
  const g = ipv6Groups(address)
  if (g === null) return null
  const nat64 = g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)
  const compat = g.slice(0, 6).every((x) => x === 0) && !(g[6] === 0 && (g[7] ?? 0) <= 1)
  if (!nat64 && !compat) return null
  const a = g[6] ?? 0
  const b = g[7] ?? 0
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`
}

/** Classify one literal IP address (v4, v6, v4-mapped, NAT64 or v4-compatible v6). */
export function classifyAddress(address: string): AddressClass {
  if (isIP(address) === 6) {
    const embedded = embeddedIpv4(address)
    if (embedded !== null) return classifyAddress(embedded)
  }
  const family = isIP(address) === 6 ? 'ipv6' : 'ipv4'
  for (const [name, list] of lists) {
    if (list.check(address, family)) return name
  }
  return 'allowed'
}

export type ResolveHost = (hostname: string) => Promise<readonly string[]>

export const resolveAllAddresses: ResolveHost = async (hostname) => {
  const found = await lookup(hostname, { all: true, verbatim: true })
  return found.map((f) => f.address)
}

export type TargetVerdict =
  | { readonly ok: true; readonly url: URL; readonly pinnedAddress: string }
  | { readonly ok: false; readonly reason: TargetRefusalReason; readonly address?: string }

export interface TargetPolicyOptions {
  readonly allowLoopback: boolean
  /** Also refuse RFC 1918, CGNAT and unique-local addresses (`private`). Default: allowed. */
  readonly denyPrivate?: boolean
  readonly resolve?: ResolveHost
}

/** Resolve `target`, judge every address, return the pinned one or the refusal. */
export async function judgeTarget(
  target: string,
  options: TargetPolicyOptions,
): Promise<TargetVerdict> {
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return { ok: false, reason: 'invalid-url' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'unsupported-protocol' }
  }
  // `URL.hostname` keeps the brackets of an IPv6 literal.
  const host = url.hostname.replace(/^\[|\]$/g, '')
  let addresses: readonly string[]
  if (isIP(host) !== 0) {
    addresses = [host]
  } else {
    try {
      addresses = await (options.resolve ?? resolveAllAddresses)(host)
    } catch {
      return { ok: false, reason: 'unresolvable' }
    }
  }
  if (addresses.length === 0) return { ok: false, reason: 'unresolvable' }
  for (const address of addresses) {
    const verdict = classifyAddress(address)
    if (verdict === 'allowed') continue
    if (verdict === 'loopback' && options.allowLoopback) continue
    return { ok: false, reason: verdict, address }
  }
  if (options.denyPrivate === true) {
    const hit = addresses.find((address) => isPrivateAddress(address))
    if (hit !== undefined) return { ok: false, reason: 'private', address: hit }
  }
  const pinned = addresses[0]
  if (pinned === undefined) return { ok: false, reason: 'unresolvable' }
  return { ok: true, url, pinnedAddress: pinned }
}
