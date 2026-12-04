/**
 * The hub's one FeaturePolicy, as a process slot (planning#921).
 *
 * The local-auth builtin creates the policy and publishes it here; the hub's
 * authorization code (same process) reads it. A slot, not a registry: one
 * value, set at init and cleared at shutdown, the way the session signing key
 * reaches every `AuthManager`. A read before init or after shutdown is `null`
 * and the caller must fail closed.
 */
import type { FeaturePolicy } from './feature-policy.js'

let slot: FeaturePolicy | null = null

export function publishFeaturePolicy(policy: FeaturePolicy): void {
  slot = policy
}

export function clearFeaturePolicy(policy: FeaturePolicy): void {
  if (slot === policy) slot = null
}

/** The hub's FeaturePolicy, or `null` when local-auth is not running. */
export function getFeaturePolicy(): FeaturePolicy | null {
  return slot
}
