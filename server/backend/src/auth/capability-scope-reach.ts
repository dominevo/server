/**
 * Can a PERSON (a D1130 grants row) carry one capability token scope? (planning#1042)
 *
 * A capability scope `{type:'capability', target, access}` reaches every
 * `METHOD_ACCESS_MAP` entry of that cap whose access is listed. A person may
 * hand that reach to a token only when EVERY such method is one the person
 * already reaches — role baseline, or a feature they hold — and none is
 * `admin`. It is all or nothing: a token is never trimmed to the methods the
 * person happens to reach.
 *
 * Methods of a DEVICE-scope cap (and role `device`) are refused outright: a
 * capability row is cross-device on a device-scope cap, so such a token would
 * reach devices the person's grants do not cover. A system-scope method that
 * names devices is already cut by the matcher (no device row in the token).
 *
 * `scopesWithin` asks it at mint time, `intersectScopes` on every verify, so
 * revoking a feature from the person empties the token.
 */
import type { GrantItem, UserScope } from '@dominevo/types'
import { grantsHoldRole, METHOD_ACCESS_MAP } from '@dominevo/types'
import { effectiveFeaturesOfItems } from '@dominevo/server/system'

/**
 * The caps a person may narrow a token to. A cap joins ONLY if every one of its
 * methods keys on the caller's own `userId` or filters its answer by the
 * subject's LIVE grants row. A token carries no grants row, so a method that
 * filters on one (`addon-pages`, `apps`) would list what the person's session
 * hides. `notification-buckets` (#1042): every method keys on `caller.userId`; `list` answers only
 * the buckets the caller owns, is granted, or receives as a system bucket, for an administrator as
 * for anyone (another person's private bucket is never listed), and the grants list is shown only to
 * who manages the bucket. A bucket the caller cannot see is `not-found`, so a token holds no more
 * than the person's session does.
 */
export const PERSON_MINTABLE_CAPABILITIES: ReadonlySet<string> = new Set([
  'notification-buckets',
  // `camera-controls` (planning#1285): `list` and `run` read the SUBJECT's live user row per call
  // (`subjectLookup`), never the token's scopes, so a token shows and runs no more than the
  // person's session does; a device credential carries it.
  'camera-controls',
  // `device-tiles` (planning#1282): every method reads the SUBJECT's live row per call and
  // judges each device by it, as `camera-controls` does.
  'device-tiles',
  // `notification-own-history` (planning#1344): its one method answers the CALLER's own history,
  // the person the hub stamps on the call (a session or a credential minted for them), never an
  // input, and it is baseline: a token shows no more than the person's session does.
  'notification-own-history',
  // `calendars-read` (planning#1364): the `calendars.view` feature decides it, and reaching its
  // methods needs the feature, so `capabilityScopeReachableUnderGrants` mints it only for a holder.
  'calendars-read',
  // `personal-device-self` (planning#1305): baseline methods that each name a `deviceId` the
  // provider checks against the caller's own device; no admin or device-role method.
  'personal-device-self',
])

export type CapabilityScopeRow = Extract<UserScope, { readonly type: 'capability' }>

export type CapabilityReachVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string }

export function capabilityScopeReachableUnderGrants(
  scope: CapabilityScopeRow,
  items: readonly GrantItem[],
  mintable: ReadonlySet<string> = PERSON_MINTABLE_CAPABILITIES,
): CapabilityReachVerdict {
  if (!mintable.has(scope.target)) {
    return {
      ok: false,
      reason: `capability '${scope.target}' is not one a person may narrow a token to`,
    }
  }
  const reached = Object.entries(METHOD_ACCESS_MAP).filter(
    ([, meta]) => meta.capName === scope.target && scope.access.includes(meta.access),
  )
  if (reached.length === 0) {
    return {
      ok: false,
      reason: `capability '${scope.target}' has no method at [${scope.access.join(',')}] to carry`,
    }
  }
  const effective = effectiveFeaturesOfItems(items)
  for (const [path, meta] of reached) {
    if (meta.capScope === 'device' || meta.role === 'device') {
      return {
        ok: false,
        reason: `capability '${scope.target}' reaches device methods ('${path}'), which a token cannot limit to your devices — mint a share-view or device scope instead`,
      }
    }
    if (!grantsHoldRole(meta.role, meta.featureId, effective)) {
      return {
        ok: false,
        reason:
          meta.role === 'feature'
            ? `capability '${scope.target}' reaches '${path}', which needs the '${meta.featureId}' feature you do not have`
            : `capability '${scope.target}' reaches '${path}', which is for administrators`,
      }
    }
  }
  return { ok: true }
}
