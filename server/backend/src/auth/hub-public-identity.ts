/** What the hub tells about its identity key (D1313): the public half, for whoever asks. */
import type { HubIdentityState } from '@dominevo/server/system'
import type { HubPublicIdentity, SignedInHubIdentity } from '@dominevo/types'

/**
 * `null` while the key cannot be read. The reason is for the log, not for the caller. The ids of the
 * earlier keys are for a caller at home, on the mesh or signed in.
 */
export function publicHubIdentity(
  state: HubIdentityState,
  withRetired: boolean,
): HubPublicIdentity | null {
  if (state.state !== 'ready') return null
  const { keyId, publicKeySpki, retired } = state.identity
  return {
    v: 1,
    keyId,
    alg: 'ES256',
    publicKeySpki,
    ...(withRetired ? { retired: retired.map((old) => ({ keyId: old })) } : {}),
  }
}

/** The same for a signed-in caller, with how calls from home were seen to arrive, when any was. */
export function signedInHubIdentity(
  state: HubIdentityState,
  homeThroughGateway: boolean | undefined,
): SignedInHubIdentity | null {
  const identity = publicHubIdentity(state, true)
  if (identity === null || homeThroughGateway === undefined) return identity
  return { ...identity, homeThroughGateway }
}
