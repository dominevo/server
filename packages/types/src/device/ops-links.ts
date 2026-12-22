/**
 * The admin-UI and viewer links an operator answer carries, built on the hub
 * address the operator flagged for app connections
 * (`local-network.getAddresses().roles.appConnections`, D729/D734) — never an
 * environment variable and never a loopback address. When no usable address
 * exists the links are `null` with the reason, not a guess.
 */
import { buildViewerLink } from '../capabilities/viewer-link-url.js'
import { devicePath } from './device-path.js'

/** The slice of the address palette the links read. */
export interface LinkAddresses {
  readonly roles: { readonly appConnections: { readonly resolved: readonly string[] } }
}

export interface OpsLinkBase {
  readonly base: string | null
  readonly reason?: string
}

export interface OpsLinks {
  readonly admin: string | null
  readonly viewer: string | null
}

const LOOPBACK = /^(localhost|127\.|\[?::1\]?$|0\.0\.0\.0)/i

function isLoopbackUrl(url: string): boolean {
  try {
    return LOOPBACK.test(new URL(url).hostname)
  } catch {
    return true
  }
}

/** The first non-loopback address flagged for app connections, or why there is none. */
export function pickLinkBase(addresses: LinkAddresses): OpsLinkBase {
  const usable = addresses.roles.appConnections.resolved.find((u) => !isLoopbackUrl(u))
  if (usable === undefined) {
    return {
      base: null,
      reason: 'no non-loopback address is flagged for app connections (Network page)',
    }
  }
  return { base: usable.replace(/\/+$/, '') }
}

export function opsLinksFor(link: OpsLinkBase, deviceId: number, atMs?: number): OpsLinks {
  if (link.base === null) return { admin: null, viewer: null }
  return {
    admin: `${link.base}${devicePath(deviceId)}`,
    viewer: buildViewerLink({
      base: { form: 'hub', hubBaseUrl: link.base },
      destination: {
        kind: 'camera',
        deviceId,
        ...(atMs !== undefined ? { atMs } : {}),
      },
    }),
  }
}
