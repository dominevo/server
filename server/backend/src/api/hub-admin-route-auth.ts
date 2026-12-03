/**
 * The gate of an admin-only HTTP route the hub serves itself (a backup
 * download, a log export): the ONE verifier, then the ONE matcher (D892,
 * planning#857).
 *
 * The route used to verify the session JWT on its own and read its `isAdmin`
 * claim, so a minted admin credential was refused, and an admin demoted since
 * login stayed an admin until the 2 h access token expired. Now every
 * credential kind arrives as a {@link Principal}, a demotion applies at the
 * verifier's next read, and the admin decision is `authorize` with a `hub-route` target.
 */
import type { CredentialVerifier, Principal } from '../auth/credential-verifier.js'
import { authorize } from '@dominevo/server/system'

export type HubAdminRouteVerdict =
  | { readonly ok: true; readonly principal: Principal }
  | { readonly ok: false; readonly status: 401 | 403; readonly error: string }

/** 401 for no / unrecognised bearer, 403 for a principal that is not an admin. */
export async function authorizeHubAdminBearer(
  verifier: CredentialVerifier,
  authHeader: string | undefined,
): Promise<HubAdminRouteVerdict> {
  if (!authHeader) return { ok: false, status: 401, error: 'Unauthorized' }
  const principal = await verifier.verify(authHeader.replace('Bearer ', ''))
  if (principal === null) return { ok: false, status: 401, error: 'Invalid token' }
  if (!authorize(principal, { kind: 'hub-route', tier: 'admin' }).ok) {
    return { ok: false, status: 403, error: 'Admin required' }
  }
  return { ok: true, principal }
}
