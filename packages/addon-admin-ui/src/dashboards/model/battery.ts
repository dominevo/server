/** When a battery level asks to be seen. Pure. */
const LOW_PERCENT = 20
const EMPTY_PERCENT = 10

export type BatteryTone = 'muted' | 'warning' | 'danger'

export function batteryTone(percent: number): BatteryTone {
  if (percent >= LOW_PERCENT) return 'muted'
  return percent < EMPTY_PERCENT ? 'danger' : 'warning'
}
