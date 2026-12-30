/**
 * What another node may call of the capabilities that decide who can sign in (planning#1625).
 *
 * A paired agent holds a valid certificate, so the mesh lets it call every published action. For
 * these capabilities that would let one compromised camera box create an administrator, plant a
 * passkey or sign an SSO bridge token. So here the answer is NO by default: a method nobody
 * listed is refused, a method added tomorrow included.
 *
 * An entry is added only for a call an addon that can run ON AN AGENT makes, and names that addon.
 * What only hub-placed addons call is not listed: they never leave the hub, and the check does not
 * apply to them.
 */
import {
  authProviderCapability,
  deviceCredentialsCapability,
  liveViewLinkCapability,
  loginMethodCapability,
  ssoBridgeCapability,
  userManagementCapability,
  userPasskeysCapability,
} from '@dominevo/types'

const NOTHING: ReadonlySet<string> = new Set()

/** `reason` in the refusal's data, for a client that must tell this from any other 403. */
export const SIGN_IN_REFUSAL_REASON = 'sign-in-capability-is-hub-only'

/** One spelling for `user-management`, `userManagement` and any other casing or separator. */
export function capKey(capName: string): string {
  return capName.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Capability → the methods another node may call. A capability absent here has no such limit. */
export const AGENT_SIGN_IN_GRANT: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    userManagementCapability.name,
    new Set([
      // net-tools (who owns a host) and pipeline-analytics (who may get a notification).
      'listUsers',
    ]),
  ],
  // Enrolment and the passkey ceremonies: no agent-placeable addon calls them.
  [userPasskeysCapability.name, NOTHING],
  // Signs what the hub exchanges for a login session. Callers: auth-oidc and local-auth, hub-only.
  [ssoBridgeCapability.name, NOTHING],
  // A password check without the login's rate limit. No addon calls it.
  [authProviderCapability.name, NOTHING],
  // Enrolment codes and revocation of device certificates. No addon calls it.
  [deviceCredentialsCapability.name, NOTHING],
  [
    liveViewLinkCapability.name,
    new Set([
      // pipeline-analytics: the ten-minute, one-camera view behind a notification.
      'mint',
      // Not `mintDeviceToken` / `revokeDeviceTokens` / `endGrants`: provider-personal-devices,
      // hub-only.
    ]),
  ],
])

const GRANT_BY_KEY: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  [...AGENT_SIGN_IN_GRANT].map(([capName, methods]) => [capKey(capName), methods]),
)

/** True for a sign-in capability's method that no other node was granted. */
export function isRefusedToAgents(capName: string, method: string): boolean {
  const granted = GRANT_BY_KEY.get(capKey(capName))
  return granted !== undefined && !granted.has(method)
}

/**
 * The capabilities whose PROVIDER takes part in signing somebody in: the ones above, and the login
 * page's entries. No addon that can run on an agent provides one, and no other node may.
 */
export const SIGN_IN_PROVIDER_CAPABILITIES: readonly string[] = [
  ...AGENT_SIGN_IN_GRANT.keys(),
  loginMethodCapability.name,
]

const SIGN_IN_PROVIDER_KEYS: ReadonlySet<string> = new Set(
  SIGN_IN_PROVIDER_CAPABILITIES.map(capKey),
)

/** True for a capability only the hub's own addons may provide, in any spelling. */
export function isSignInCapability(capName: string): boolean {
  return SIGN_IN_PROVIDER_KEYS.has(capKey(capName))
}
