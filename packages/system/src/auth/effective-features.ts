/**
 * What a PERSON holds, as the hub's authorization asks it (planning#921).
 *
 * Reads the hub's FeaturePolicy from its process slot (local-auth publishes it;
 * authorization runs in the same process). Memory only, no I/O. A missing
 * policy (local-auth not started, or already stopped) fails closed: a person
 * holds no feature, and an admin is never decided here.
 */
import { grantItemsOf, type GrantItem, type UserScope } from '@dominevo/types'
import { getFeaturePolicy } from '../builtins/local-auth/feature-policy-slot.js'

const NO_FEATURES: ReadonlySet<string> = new Set()

/** The effective feature ids (app roots included) of a person holding these grant items. */
export function effectiveFeaturesOfItems(items: readonly GrantItem[]): ReadonlySet<string> {
  const policy = getFeaturePolicy()
  if (policy === null) return NO_FEATURES
  return policy.effectiveFor({ kind: 'grants', items: [...items] })
}

/**
 * What a principal with these scope rows holds, for `auth.me` and the Users
 * preview: an admin holds every catalog id, a person holds what its grants row
 * resolves to, anything else (a token, no grants row) holds nothing.
 */
export function effectiveFeaturesOfScopes(
  isAdmin: boolean,
  scopes: readonly UserScope[],
): ReadonlySet<string> {
  const policy = getFeaturePolicy()
  if (policy === null) return NO_FEATURES
  if (isAdmin) return policy.effectiveFor({ kind: 'admin' })
  const items = grantItemsOf(scopes)
  return items === null ? NO_FEATURES : effectiveFeaturesOfItems(items)
}
