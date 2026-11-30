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
  | 'unresolvable'

export type AddressClass =
  | 'allowed'
  | Exclude<TargetRefusalReason, 'invalid-url' | 'unsupported-protocol' | 'unresolvable'>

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

/** Classify one literal IP address (v4, v6, or v4-mapped v6). */
export function classifyAddress(address: string): AddressClass {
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
  const pinned = addresses[0]
  if (pinned === undefined) return { ok: false, reason: 'unresolvable' }
  return { ok: true, url, pinnedAddress: pinned }
}
