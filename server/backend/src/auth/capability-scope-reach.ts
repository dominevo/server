/**
 * Can a PERSON (a D1130 grants row) carry one capability token scope? (planning#1042)
 *
 * A capability scope `{type:'capability', target, access}` reaches every
 * `METHOD_ACCESS_MAP` entry of that cap whose access is listed. A person may
 * hand that reach to a token only when EVERY such method is one the person
 * already reaches (role baseline, or a feature they hold) or one the token
 * cannot call at all: an admin method MOUNTED behind the admin gate
 * (`adminGate`, D1240), which refuses every narrowed token, an
 * administrator's included. An admin method mounted `protected` has no such
 * gate and refuses the whole scope, and so does a map row that does not say.
 * At least one method must be left to carry. The row itself is all or
 * nothing: a token is never trimmed to the methods the person reaches.
 *
 * Methods of a DEVICE-scope cap (and role `device`) are refused outright: a
 * capability row is cross-device on a device-scope cap, so such a token would
 * reach devices the person's grants do not cover. A system-scope method that
 * names devices is already cut by the matcher (no device row in the token).
 *
 * `scopesWithin` asks it at mint time, `intersectScopes` on every verify, so
 * revoking a feature from the person empties the token.
 */
import type { GrantItem, MethodAccessRecord, UserScope } from '@dominevo/types'
import { grantsHoldRole, METHOD_ACCESS_MAP } from '@dominevo/types'
import { effectiveFeaturesOfItems } from '@dominevo/server/system'

/**
 * The caps a person may narrow a token to. A cap joins ONLY if every one of its
 * methods keys on the caller's own `userId` or filters its answer by the
 * subject's LIVE grants row. A token carries no grants row, so a method that
 * filters on one (`addon-pages`, `apps`) would list what the person's session
 * hides.
 */
export const PERSON_MINTABLE_CAPABILITIES: ReadonlySet<string> = new Set([
  // `camera-controls` (planning#1285): `list` and `run` read the SUBJECT's live user row per call
  // (`subjectLookup`), never the token's scopes, so a token shows and runs no more than the
  // person's session does; a device credential carries it.
  'camera-controls',
  // `device-tiles` (planning#1282): every method reads the SUBJECT's live row per call and
  // judges each device by it, as `camera-controls` does.
  'device-tiles',
  // `notification-own-history` (planning#1344, #1426): every method answers or changes the CALLER's
  // own inbox, the person the hub stamps on the call (a session or a credential minted for them),
  // never an input, and it is baseline: a token shows and changes no more than the person's session
  // does. The writes (mark read, delete) touch only the caller's own copy.
  'notification-own-history',
  // `calendars-read` (planning#1364): the `calendars.view` feature decides it, and reaching its
  // methods needs the feature, so `capabilityScopeReachableUnderGrants` mints it only for a holder.
  'calendars-read',
  // `weather-forecast` (planning#1660): the `weather.view` feature decides it, and every method
  // answers for the CALLER the hub stamps: their own places, never an input's.
  'weather-forecast',
  // `personal-device-self` (planning#1305): baseline methods that each name a `deviceId` the
  // provider checks against the caller's own device; no admin or device-role method.
  'personal-device-self',
])

export type CapabilityScopeRow = Extract<UserScope, { readonly type: 'capability' }>

export type CapabilityReachVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string }

/** The facts of one method the verdict reads. An absent `adminGate` is read as "no gate". */
export type MethodReachFacts = Pick<
  MethodAccessRecord,
  'capName' | 'capScope' | 'access' | 'role' | 'featureId'
> &
  Partial<Pick<MethodAccessRecord, 'adminGate'>>

export function capabilityScopeReachableUnderGrants(
  scope: CapabilityScopeRow,
  items: readonly GrantItem[],
  mintable: ReadonlySet<string> = PERSON_MINTABLE_CAPABILITIES,
  methods: Readonly<Record<string, MethodReachFacts>> = METHOD_ACCESS_MAP,
): CapabilityReachVerdict {
  if (!mintable.has(scope.target)) {
    return {
      ok: false,
      reason: `capability '${scope.target}' is not one a person may narrow a token to`,
    }
  }
  const reached = Object.entries(methods).filter(
    ([, meta]) => meta.capName === scope.target && scope.access.includes(meta.access),
  )
  if (reached.length === 0) {
    return {
      ok: false,
      reason: `capability '${scope.target}' has no method at [${scope.access.join(',')}] to carry`,
    }
  }
  const effective = effectiveFeaturesOfItems(items)
  let carried = 0
  for (const [path, meta] of reached) {
    if (meta.capScope === 'device' || meta.role === 'device') {
      return {
        ok: false,
        reason: `capability '${scope.target}' reaches device methods ('${path}'), which a token cannot limit to your devices — mint a share-view or device scope instead`,
      }
    }
    // The gate on the route refuses the token by itself, so the scope hands nothing over here.
    if (meta.role === 'admin' && meta.adminGate === true) continue
    if (!grantsHoldRole(meta.role, meta.featureId, effective)) {
      return {
        ok: false,
        reason:
          meta.role === 'feature'
            ? `capability '${scope.target}' reaches '${path}', which needs the '${meta.featureId}' feature you do not have`
            : `capability '${scope.target}' reaches '${path}', which is for administrators`,
      }
    }
    carried += 1
  }
  if (carried === 0) {
    return {
      ok: false,
      reason: `capability '${scope.target}' reaches only methods for administrators`,
    }
  }
  return { ok: true }
}
