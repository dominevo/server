/**
 * The two rule conditions whose EMPTY list is an authored value: `identities: []` is "only known
 * faces", `plates: { values: [] }` is "any readable plate". Every rule editor prunes empty values on
 * save; one that prunes these widens the rule without a word.
 */

/**
 * The `NcConditions` keys whose EMPTY value is authored, not unset.
 *
 * `identitiesExclude` is deliberately NOT here: the hub reads an empty exclude
 * list as "exclude nobody", which is exactly what absence means, so pruning it
 * loses nothing and keeping it would leave a condition the operator emptied
 * stuck on the rule with no way to remove it.
 */
export const NC_AUTHORED_EMPTY_SCOPE_KEYS = { identities: true, plates: true } as const
export type NcAuthoredEmptyScopeKey = keyof typeof NC_AUTHORED_EMPTY_SCOPE_KEYS

/** True when `key` is one whose empty value carries meaning. */
export function isAuthoredEmptyScopeKey(key: string): key is NcAuthoredEmptyScopeKey {
  return Object.prototype.hasOwnProperty.call(NC_AUTHORED_EMPTY_SCOPE_KEYS, key)
}

/**
 * True when this `(key, value)` pair is an EMPTY-but-AUTHORED recognition scope
 * — the one case a generic emptiness check must not prune.
 *
 * Shape-checked rather than trusted: `identities` must actually be an array and
 * `plates` an object carrying a `values` array, so a malformed value still falls
 * through to the ordinary prune instead of being written back verbatim.
 */
export function isAuthoredEmptyScope(key: string, value: unknown): boolean {
  if (!isAuthoredEmptyScopeKey(key)) return false
  if (key === 'identities') return Array.isArray(value) && value.length === 0
  if (value === null || typeof value !== 'object' || !('values' in value)) return false
  const values = value.values
  return Array.isArray(values) && values.length === 0
}
