/**
 * Per-device capability binding record. For each capability a device supports,
 * one entry tells consumers which addon+node currently serves it (native or
 * wrapper) and which addon provides the underlying native in case a wrapper is
 * active.
 */
export interface DeviceBindingEntry {
  capName: string
  /** Currently-active provider: the wrapper addon id when a wrapper is bound,
   *  else equal to `nativeAddonId`. */
  providerAddonId: string
  /** Node where the active provider runs. 'hub' for native; may vary for wrappers. */
  providerNodeId: string
  /** Always the addon id of the underlying native provider for the device. */
  nativeAddonId: string
  /**
   * True for an entry of a COLLECTION cap: every source of such a cap is reached
   * by its addon id as a wrapper would be, even when that source is the device's
   * native addon (then `providerAddonId === nativeAddonId` yet the entry is NOT
   * the native binding). Absent for every other entry.
   */
  collectionSource?: boolean
  /**
   * Which of the cap's methods the bound NATIVE provider implements. Absent
   * means "all of them" (an older worker, or a wrapper): the kernel then
   * derives device features from the cap being bound alone, never from nothing.
   */
  implementedMethods?: string[]
}

/** The fields of a binding entry that decide whether a wrapper serves it. */
export type BindingProviderFacts = Pick<
  DeviceBindingEntry,
  'providerAddonId' | 'nativeAddonId' | 'collectionSource'
>

/**
 * D13: the ONE place that says whether a binding is served by a wrapper (or a
 * collection source) rather than by the device's native provider. Consumers
 * ask this, never compare the ids themselves, and resolve a `(cap, device)`
 * pair to a provider through `getProviderForDevice`.
 */
export function isWrapperBinding(entry: BindingProviderFacts): boolean {
  return entry.collectionSource === true || entry.providerAddonId !== entry.nativeAddonId
}

export interface DeviceBinding {
  /** Numeric device id — matches `IDevice.id`. */
  deviceId: number
  entries: DeviceBindingEntry[]
}
