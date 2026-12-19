/**
 * "What may THIS caller do on THIS device?" — the per-device answer a device
 * card needs to draw its controls enabled or disabled-with-a-reason.
 *
 * It is not a second scope check: it runs the SAME `authorize` the
 * `protectedProcedure` middleware runs, over the SAME scopes
 * ({@link enforcedScopesOf}), against a canonical device method per access
 * flavour. So the card and the hub cannot disagree about whether the device
 * is in the caller's grant; the hub still checks every real call.
 *
 * Pure module — no tRPC machinery — so the spec exercises it directly.
 */
import { METHOD_ACCESS_MAP } from '@dominevo/server/system'
import { ADMIN_SCOPE, type CredentialScope, type UserScope } from '@dominevo/types'
import { personSessionScopes } from '../../auth/person-session-scopes.js'
import {
  type AuthPrincipal,
  type AuthVerdict,
  authorize,
  type DeviceScopeLookup,
} from '@dominevo/server/system'
import type { LiveViewOwner } from '../../auth/credential-verifier.js'
import type { AuthenticatedAgent } from './trpc.context.js'

/** A device-scope `view` method with the `viewer` role (the auto-injected getStatus). */
export const DEVICE_VIEW_PROBE = 'switch.getStatus'
/**
 * A device-scope `create` method with the `viewer` role: what a device command
 * needs (device in the grant, `create` access, no viewer feature). A grant
 * narrowed to one capability (`capability:<name>`) is answered for `switch`
 * only; the hub refuses the other capabilities' commands on the real call.
 */
export const DEVICE_COMMAND_PROBE = 'switch.setState'

/** What the caller may do on one device. */
export interface DeviceAccess {
  readonly view: boolean
  readonly command: boolean
}

function assertProbe(path: string, access: 'view' | 'create'): void {
  const meta = METHOD_ACCESS_MAP[path]
  if (meta === undefined || meta.capScope !== 'device' || meta.access !== access) {
    throw new Error(
      `device-access: probe '${path}' is not a device-scope ${access} method (codegen drift)`,
    )
  }
}
assertProbe(DEVICE_VIEW_PROBE, 'view')
assertProbe(DEVICE_COMMAND_PROBE, 'create')

/**
 * The scopes the middleware authorizes a caller with. A person (interactive,
 * non-admin) is decided by the viewer row alone (D921); a token keeps its rows.
 */
export function enforcedScopesOf(user: AuthenticatedAgent): readonly CredentialScope[] {
  const raw = user.scopes ?? []
  return user.interactive === true && !user.isAdmin ? personSessionScopes(raw) : raw
}

/**
 * The slice of `user` that `authorize` reads, with the scopes the caller
 * decided to authorize it with (`enforcedScopesOf(user)` for a procedure, the
 * raw rows for the admin tier).
 */
export function authPrincipalOf(
  user: AuthenticatedAgent,
  scopes: readonly CredentialScope[] = enforcedScopesOf(user),
): AuthPrincipal {
  return {
    subjectId: user.id,
    scopes,
    isAdmin: user.isAdmin,
    interactive: user.interactive === true,
  }
}

/** The principal a device credential's owner is, as their own session would be asked. */
function ownerPrincipalOf(user: AuthenticatedAgent, owner: LiveViewOwner): AuthPrincipal {
  return {
    subjectId: user.id,
    scopes: owner.isAdmin ? [ADMIN_SCOPE] : personSessionScopes(owner.scopes),
    isAdmin: owner.isAdmin,
    interactive: true,
  }
}

/**
 * The tRPC procedure verdict for `user` (planning#1334). A device-bound credential (a phone's or a
 * watch's) sees what its OWNER sees: when its own scopes refuse the call, the owner is asked the
 * same question as their own session would be, read now and never frozen at mint, and a yes
 * proves the devices only. The capability grants of the credential itself still decide, so a
 * watch token stays refused on anything outside its grants.
 */
export function authorizeProcedureFor(
  user: AuthenticatedAgent,
  path: string,
  input: unknown,
  lookup: DeviceScopeLookup | undefined,
): AuthVerdict {
  const own = authorize(authPrincipalOf(user), { kind: 'procedure', path, input, lookup })
  const owner = user.liveViewOwner
  if (own.ok || user.deviceBinding === undefined || owner === undefined) return own
  const ownerVerdict = authorize(ownerPrincipalOf(user, owner), {
    kind: 'procedure',
    path,
    input,
    lookup,
  })
  if (!ownerVerdict.ok) return own
  return authorize(authPrincipalOf(user), {
    kind: 'procedure',
    path,
    input,
    lookup,
    deviceReachProven: true,
  })
}

/** {@link DeviceAccess} for `user` on `deviceId`, decided by the hub's own matcher. */
export function deviceAccessOf(
  user: AuthenticatedAgent,
  deviceId: number,
  lookup: DeviceScopeLookup | undefined,
): DeviceAccess {
  const input = { deviceId }
  // The same verdict the middleware gives, so a device credential's owner reach reads alike here.
  const probe = (path: string) => authorizeProcedureFor(user, path, input, lookup).ok
  return {
    view: probe(DEVICE_VIEW_PROBE),
    command: probe(DEVICE_COMMAND_PROBE),
  }
}

/**
 * The cap method a WebRTC live view opens a session with. A live-media data plane (planning#1282)
 * asks the SAME question of the SAME matcher, so a picture and a live view cannot disagree about
 * who may watch a camera.
 */
export const LIVE_MEDIA_PROBE = 'webrtcSession.createSession'
assertProbe(LIVE_MEDIA_PROBE, 'create')

/**
 * The question a `deviceGate: 'talk'` plane asks (planning#1282 P3e): may this caller open a
 * talk session through the camera's speaker, `create` on that device.
 */
export const TALK_PROBE = 'intercom.startTalkSession'
assertProbe(TALK_PROBE, 'create')

/** The slice of a verified principal the live-media check reads (a data-plane `Principal`). */
export interface LiveMediaCaller {
  readonly subjectId: string
  readonly scopes: readonly CredentialScope[]
  readonly isAdmin: boolean
  readonly interactive: boolean
  /** A device credential's owner as it stands now; see `Principal.liveViewOwner`. */
  readonly liveViewOwner?: {
    readonly isAdmin: boolean
    readonly scopes: readonly UserScope[]
  }
}

/**
 * May `caller` watch `deviceId` right now? Exactly
 * `authorize(principal, { kind: 'procedure', path: 'webrtcSession.createSession', input: { deviceId }, lookup })`
 * over the scopes the tRPC middleware would enforce (a person is decided by the viewer row alone,
 * D921). Run on EVERY request: the caller is the principal the verifier just returned, so a
 * credential revoked or narrowed mid-session stops being served on its next request.
 */
export function liveMediaAccessOf(
  caller: LiveMediaCaller,
  deviceId: number,
  lookup: DeviceScopeLookup | undefined,
  probe: typeof LIVE_MEDIA_PROBE | typeof TALK_PROBE = LIVE_MEDIA_PROBE,
): boolean {
  const asked = (principal: AuthPrincipal): boolean =>
    authorize(principal, {
      kind: 'procedure',
      path: probe,
      input: { deviceId },
      lookup,
    }).ok
  const scopes =
    caller.interactive && !caller.isAdmin ? personSessionScopes(caller.scopes) : caller.scopes
  if (
    asked({
      subjectId: caller.subjectId,
      scopes,
      isAdmin: caller.isAdmin,
      interactive: caller.interactive,
    })
  ) {
    return true
  }
  // A phone's device credential watches what its owner watches: the owner's own live-view
  // question, as their session would be asked it, never a grant stored on the credential.
  const owner = caller.liveViewOwner
  if (owner === undefined) return false
  return asked({
    subjectId: caller.subjectId,
    scopes: owner.isAdmin ? [ADMIN_SCOPE] : personSessionScopes(owner.scopes),
    isAdmin: owner.isAdmin,
    interactive: true,
  })
}
