import type { UnraidBroker } from './unraid-broker.js'
import { UnraidReconciler, type UnraidReconcilerDeps } from './unraid-reconciler.js'

/** What the addon hands the reconciler, with the broker it may not have built yet. */
export interface UnraidReconcilerWiring extends Omit<UnraidReconcilerDeps, 'forgetIntegration'> {
  /** The broker serving the integrations now; null before it is built and after stop. */
  readonly broker: () => Pick<UnraidBroker, 'forget'> | null
}

/**
 * The reconciler as the addon runs it: a deleted integration also loses the broker
 * subscriptions held for it. The broker is read on each call, never captured.
 */
export function buildUnraidReconciler(wiring: UnraidReconcilerWiring): UnraidReconciler {
  const { broker, ...deps } = wiring
  return new UnraidReconciler({
    ...deps,
    forgetIntegration: (integrationId) => {
      broker()?.forget(integrationId)
    },
  })
}
