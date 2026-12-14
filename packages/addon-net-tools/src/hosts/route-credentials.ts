import type { NetFilesRefusal, NetReachSignIn, NetReachSshTarget } from '@dominevo/types'
import type { IdentityVault } from './identity-vault.js'
import type { TrustLedger } from './trust-ledger.js'

export interface RouteCredentialsDeps {
  readonly vault: IdentityVault
  readonly ledger: TrustLedger
}

export interface RouteCredentials {
  readonly kind: 'credentials'
  readonly target: NetReachSshTarget
  readonly signIn: NetReachSignIn
}

type Refused = Exclude<NetFilesRefusal['reason'], 'host-key-unknown' | 'host-key-changed'>

const refuse = (reason: Refused, detail: string): NetFilesRefusal => ({
  kind: 'refused',
  reason,
  detail,
})

/** The sign-in an identity resolves to, or why there is none. No host key is involved. */
export async function resolveSignIn(
  deps: RouteCredentialsDeps,
  owner: string,
  identityId: string | null,
): Promise<{ readonly kind: 'sign-in'; readonly signIn: NetReachSignIn } | NetFilesRefusal> {
  if (identityId === null) return refuse('no-sign-in', 'the host has no sign-in')
  const resolved = await deps.vault.resolve(owner, identityId)
  if (resolved.kind === 'missing') return refuse('no-sign-in', resolved.detail)
  if (resolved.kind === 'unavailable') return refuse('sign-in-unavailable', resolved.detail)
  return { kind: 'sign-in', signIn: resolved.signIn }
}

/**
 * What an SSH connection to `(address, port)` needs, or why there will be none: the pinned
 * host key first (without one nothing is resolved from the keychain; a pin belongs to the
 * address and port it was confirmed on), then the sign-in. Files and the terminal share it. Only the owner's pin and the owner's identity are read: a host of
 * another user, or an identity of another user, resolves to nothing (D1170).
 */
export async function resolveRouteCredentials(
  deps: RouteCredentialsDeps,
  owner: string,
  hostId: string,
  address: string,
  port: number,
  identityId: string | null,
): Promise<RouteCredentials | NetFilesRefusal> {
  const pinned = await deps.ledger.pinFor(owner, hostId, port)
  if (pinned === null) return { kind: 'refused', reason: 'host-key-unknown' }
  const signIn = await resolveSignIn(deps, owner, identityId)
  if (signIn.kind !== 'sign-in') return signIn
  return {
    kind: 'credentials',
    target: { address, port, pinnedSha256: pinned.hostKey.sha256 },
    signIn: signIn.signIn,
  }
}
