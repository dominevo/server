/**
 * Save-time guard of a device report: the device must bind the `energy-system`
 * capability (planning#1138). One per-device bindings read through `ctx.api`
 * (never the global capability list, D12/D13), made when an operator saves a
 * rule — off the event path.
 *
 * A read that FAILED is not "the device has no such cap": it refuses with its own
 * reason (`unverifiable`) rather than accepting a rule nothing can deliver, and
 * rather than blaming a device that may be perfectly fine (D393, D315).
 */
import type { NcReadDeviceBindings } from '../alerts/battery-cap-census.js'
import { DEVICE_REPORT_ENERGY_CAP } from './device-report-rule.js'

export type NcDeviceReportDeviceRefusalReason = 'not-energy-system' | 'unverifiable'

export class NcDeviceReportDeviceRefusal extends Error {
  readonly reason: NcDeviceReportDeviceRefusalReason
  readonly deviceId: number
  constructor(reason: NcDeviceReportDeviceRefusalReason, deviceId: number, detail?: string) {
    super(
      reason === 'not-energy-system'
        ? `device report refused: device ${String(deviceId)} does not bind the '${DEVICE_REPORT_ENERGY_CAP}' capability`
        : `device report refused: could not verify that device ${String(deviceId)} binds the '${DEVICE_REPORT_ENERGY_CAP}' capability${detail === undefined ? '' : ` (${detail})`}`,
    )
    this.name = 'NcDeviceReportDeviceRefusal'
    this.reason = reason
    this.deviceId = deviceId
  }
}

/** Resolves when the device binds `energy-system`; otherwise throws {@link NcDeviceReportDeviceRefusal}. */
export async function assertDeviceBindsEnergySystem(
  readBindings: NcReadDeviceBindings,
  deviceId: number,
): Promise<void> {
  let entries: Awaited<ReturnType<NcReadDeviceBindings>>['entries']
  try {
    entries = (await readBindings(deviceId)).entries
  } catch (err) {
    throw new NcDeviceReportDeviceRefusal(
      'unverifiable',
      deviceId,
      err instanceof Error ? err.message : String(err),
    )
  }
  if (!entries.some((entry) => entry.capName === DEVICE_REPORT_ENERGY_CAP)) {
    throw new NcDeviceReportDeviceRefusal('not-energy-system', deviceId)
  }
}
