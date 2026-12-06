import type { CcuDeviceRow } from '../ccu/ccu-schemas.js'

/**
 * The devices that appeared on the CCU since the pairing tab took its baseline: nothing before the
 * baseline is known (so nothing is "new"), then every address the baseline did not hold.
 */
export function justAdded(
  baseline: ReadonlySet<string> | null,
  devices: readonly CcuDeviceRow[],
): readonly CcuDeviceRow[] {
  if (baseline === null) return []
  return devices.filter((device) => !baseline.has(device.address))
}

/**
 * What the Pairing tab lists as found: every device in the CCU inbox, plus the ones that appeared since
 * the tab opened, deduped by address; a device confirmed in this session is gone either way. Before the
 * baseline is known only the inbox shows.
 */
export function foundDevices(
  baseline: ReadonlySet<string> | null,
  devices: readonly CcuDeviceRow[],
  confirmed: ReadonlySet<string>,
): readonly CcuDeviceRow[] {
  const fresh = new Set(justAdded(baseline, devices).map((device) => device.address))
  return devices.filter(
    (device) =>
      !confirmed.has(device.address) && (device.inbox === true || fresh.has(device.address)),
  )
}
