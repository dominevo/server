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
   * Which of the cap's methods the bound NATIVE provider implements. Absent
   * means "all of them" (an older worker, or a wrapper): the kernel then
   * derives device features from the cap being bound alone, never from nothing.
   */
  implementedMethods?: string[]
}

export interface DeviceBinding {
  /** Numeric device id — matches `IDevice.id`. */
  deviceId: number
  entries: DeviceBindingEntry[]
}
