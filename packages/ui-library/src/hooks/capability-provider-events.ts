/**
 * The events after which `addons.listCapabilityProviders` / `addons.list` can
 * answer differently: an addon came, went, crashed or was stopped, its runner
 * died (terminally, or to be respawned) or its node went away or came back, or a
 * capability was bound to another provider. They only make the provider lists
 * faster than their 5 s poll: a capability registering with the hub
 * (`registerNode`) announces nothing on the bus, so the poll stays.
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
  EventCategory.ProcessCrashed,
  EventCategory.WorkerOffline,
  EventCategory.WorkerOnline,
  EventCategory.CapabilityBindingChanged,
  EventCategory.SystemAddonsReady,
]

/**
 * What makes the instance list of an addon's `integration-instances` holder
 * move through the hub: an instance created, deleted or updated, or switched.
 * It is NOT every change of the list: an instance's `status` follows the
 * addon's own probes, which announce nothing, so a holder's list keeps a poll
 * and follows these only to be faster than it.
 */
export const INSTANCE_LIST_EVENTS: readonly EventCategory[] = [
  EventCategory.IntegrationInstancesChanged,
  EventCategory.IntegrationEnabled,
  EventCategory.IntegrationDisabled,
  EventCategory.IntegrationDeleted,
]

/** `addons.listCapabilityProviders`, as a procedure path. */
export const LIST_CAPABILITY_PROVIDERS_PATH: readonly string[] = [
  'addons',
  'listCapabilityProviders',
]

/** `addons.list`, as a procedure path. */
export const ADDONS_LIST_PATH: readonly string[] = ['addons', 'list']
