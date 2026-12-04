import type { CcuDeviceRow, CcuFaultRow } from '../ccu/ccu-schemas.js'

export type DeviceIssue = 'unreach' | 'sabotage' | 'lowBattery' | 'configPending' | 'ok'

/** The most urgent thing wrong with a device, for the filter chips. */
export function deviceIssue(row: CcuDeviceRow): DeviceIssue {
  if (row.unreach === true) return 'unreach'
  if (row.sabotage === true) return 'sabotage'
  if (row.lowBattery === true) return 'lowBattery'
  if (row.configPending === true) return 'configPending'
  return 'ok'
}

/** Errors above warnings: the faults list's default order. */
export function severityRank(severity: CcuFaultRow['severity']): number {
  return severity === 'error' ? 0 : 1
}
