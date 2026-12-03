/**
 * Where a cross-device sign-in approval may be offered (planning#895).
 *
 * The `publicEndpoint` role resolves automatically, falling back from the
 * tunnel to the mesh to the LAN address, so "resolved" is not "public". The
 * approval is offered only when the passkey can actually RUN on that origin:
 * its host is not an IP literal and equals the passkey `rpId` or is a
 * subdomain of it. Anything else answers `null` and the sign-in screen keeps
 * the "open the domain URL" hint.
 */
import type { CapabilityRegistry } from '@dominevo/server/system'
import type { ILoginMethodProvider } from '@dominevo/types'
import { isAuthAddonDisabled } from './auth-provider-gate.js'

const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/

/** `true` for an IPv4 dotted quad or an IPv6 literal (bracketed or bare). */
export function isIpLiteral(hostname: string): boolean {
  const bare = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
  return IPV4_RE.test(bare) || bare.includes(':')
}

/** The passkey can run on `hostname`: a domain equal to, or under, one of the rpIds. */
export function passkeyRunsOn(hostname: string, rpIds: readonly string[]): boolean {
  if (hostname === '' || isIpLiteral(hostname)) return false
  const host = hostname.toLowerCase()
  return rpIds.some((raw) => {
    const rpId = raw.toLowerCase()
    return rpId !== '' && (host === rpId || host.endsWith(`.${rpId}`))
  })
}

/** The rpIds of the second-factor passkey arms the enabled auth addons contribute. */
export async function secondFactorRpIds(registry: CapabilityRegistry): Promise<readonly string[]> {
  const out: string[] = []
  for (const [addonId, provider] of registry.getCollectionEntries<ILoginMethodProvider>(
    'login-method',
  )) {
    if (isAuthAddonDisabled(registry, addonId)) continue
    try {
      for (const method of await provider.getLoginMethods()) {
        if (method.kind === 'passkey' && method.stage === 'second-factor') out.push(method.rpId)
      }
    } catch {
      // A provider that cannot answer contributes nothing.
    }
  }
  return out
}

/**
 * The hub's public origin, or `null` when it has none that the passkey can run
 * on: no `local-network` provider, no resolved endpoint, a LAN / IP address, or
 * a domain outside every passkey rpId.
 */
export async function approvalOrigin(registry: CapabilityRegistry | null): Promise<string | null> {
  const network = registry?.getSingleton('local-network')
  if (!registry || !network) return null
  try {
    const role = (await network.getAddresses({})).roles.publicEndpoint
    if (role.resolved === null || role.source === 'none') return null
    const url = new URL(role.resolved)
    if (!passkeyRunsOn(url.hostname, await secondFactorRpIds(registry))) return null
    return url.origin
  } catch {
    return null
  }
}
