/**
 * The hub's words about the caller of a data-plane request, for HTTP and WebSocket alike. Only the
 * WRITING lives here: the proxy that carries the request drops the client's copies
 * (`isHubOwnedRequestHeader`) and takes these as a required option, so no path can forget either half.
 * The addon reads them back with `dataPlaneCallerOf`. A caller whose subject id is empty is written
 * as nobody: an addon then answers "not known", never a half-written identity.
 */
import { effectiveFeaturesOfItems } from '@dominevo/server/system'
import {
  CALLER_CREDENTIAL_HEADER,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_FEATURE_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_OWN_SESSION_HEADER,
  CALLER_USER_ID_HEADER,
  CALLER_USERNAME_HEADER,
  type CredentialScope,
  capabilityScopesOf,
  grantItemsOf,
} from '@dominevo/types'
import { credentialKeyOf } from '../../auth/credential-key.js'

/** What the headers need of a verified principal. */
export interface VerifiedCaller {
  readonly username: string
  readonly subjectId: string
  /** The row behind the credential. The addon gets a key of it, never the id. */
  readonly credentialId: string
  readonly isAdmin: boolean
  /** A person's own session. A token is not one, whoever made it. */
  readonly interactive: boolean
  readonly scopes: readonly CredentialScope[]
  /** The personal device a device credential is bound to; absent for any other caller. */
  readonly deviceBinding?: number
}

/** A public plane: the hub verified nobody and says so by writing nothing. */
export const NO_CALLER_HEADERS: Readonly<Record<string, string>> = {}

/** The same reading of a person as a capability call's `caller.features`. */
function holdsFeature(caller: VerifiedCaller, feature: string): boolean {
  if (caller.isAdmin || !caller.interactive) return false
  const items = grantItemsOf(capabilityScopesOf(caller.scopes))
  return items !== null && effectiveFeaturesOfItems(items).has(feature)
}

/** Signed in themselves, on this request: what a token, a device and a link never are. */
function isOwnSession(
  shareHeaders: Readonly<Record<string, string>> | null,
  caller: VerifiedCaller,
): boolean {
  return shareHeaders === null && caller.interactive && caller.deviceBinding === undefined
}

/** `declaredFeature`: the one the plane declares; `undefined` = it declares none. */
export function callerHeadersOf(
  shareHeaders: Readonly<Record<string, string>> | null,
  caller: VerifiedCaller,
  declaredFeature: string | undefined,
): Readonly<Record<string, string>> {
  const credentialKey = credentialKeyOf(caller)
  return {
    ...shareHeaders,
    ...(caller.username !== ''
      ? { [CALLER_USERNAME_HEADER]: encodeURIComponent(caller.username) }
      : {}),
    ...(caller.subjectId !== ''
      ? {
          [CALLER_USER_ID_HEADER]: encodeURIComponent(caller.subjectId),
          [CALLER_IS_ADMIN_HEADER]: caller.isAdmin ? '1' : '0',
          ...(credentialKey !== null ? { [CALLER_CREDENTIAL_HEADER]: credentialKey } : {}),
          ...(isOwnSession(shareHeaders, caller) ? { [CALLER_OWN_SESSION_HEADER]: '1' } : {}),
          ...(declaredFeature !== undefined && holdsFeature(caller, declaredFeature)
            ? { [CALLER_FEATURE_HEADER]: encodeURIComponent(declaredFeature) }
            : {}),
        }
      : {}),
    ...(caller.deviceBinding !== undefined
      ? { [CALLER_DEVICE_BINDING_HEADER]: String(caller.deviceBinding) }
      : {}),
  }
}
