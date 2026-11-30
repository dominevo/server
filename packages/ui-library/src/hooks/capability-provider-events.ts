/**
 * The events after which `addons.listCapabilityProviders` / `addons.list` can
 * answer differently: an addon came, went or changed state, or a capability
 * was bound to another provider. The hooks that list the instances of a
 * capability follow these instead of polling the provider lists.
 */
import { EventCategory } from '@dominevo/types'

export const CAPABILITY_PROVIDER_EVENTS: readonly EventCategory[] = [
  EventCategory.AddonStarted,
  EventCategory.AddonStopped,
  EventCategory.AddonRestarted,
  EventCategory.AddonUpdated,
  EventCategory.AddonInstalled,
  EventCategory.AddonUninstalled,
  EventCategory.AddonCrashed,
  EventCategory.AddonRunnerFailed,
  EventCategory.AddonLoadFailed,
  EventCategory.AddonLoadRecovered,
  EventCategory.CapabilityBindingChanged,
  EventCategory.SystemAddonsReady,
]

/** `addons.listCapabilityProviders`, as a procedure path. */
export const LIST_CAPABILITY_PROVIDERS_PATH: readonly string[] = [
  'addons',
  'listCapabilityProviders',
]
