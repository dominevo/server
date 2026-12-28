/**
 * Narrow interface covering the three members the helper touches on a device.
 * Both `IDevice` (production) and test fakes satisfy it structurally without
 * any casts.
 */
export interface OfflineTarget {
  readonly online: boolean
  readonly config: { get(key: string): unknown }
  markOnline(online: boolean): void
}

/**
 * Set every Homematic device belonging to `integrationId` (the CCU box and
 * its products) to the requested online state. Called in two directions:
 *
 * - **offline** (`online: false`): when the CCU connection drops — devices
 *   that have lost their physical link should not appear reachable in the UI.
 * - **online** (`online: true`): when the CCU reconnects — restores liveness
 *   for the devices whose session is back. A device the CCU itself cannot reach
 *   refuses it (`HmReachWatch`) and stays offline.
 *
 * `devices` is the addon-scoped device list (`deviceRegistry.getAllForAddon`),
 * so the only remaining filter is the integration id. Every Homematic device
 * (the CCU box, a Container, and each accessory child) carries it in its config
 * blob.
 *
 * A device that already reads online is told so all the same: after a restart it
 * is only seeded online (`unknown`), and this is the word that confirms it.
 * `markOnline` ignores a value that is confirmed already, so reconnect storms
 * write nothing.
 *
 * Returns the count of devices whose `online` actually changed.
 */
export function setIntegrationDevicesOnline(
  devices: ReadonlyArray<OfflineTarget>,
  integrationId: string,
  online: boolean,
): number {
  let count = 0
  for (const dev of devices) {
    if (dev.config.get('integrationId') !== integrationId) continue
    const before = dev.online
    if (!online && !before) continue
    dev.markOnline(online)
    if (dev.online !== before) count += 1
  }
  return count
}
