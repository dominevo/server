/**
 * The picture of each mode of a thermostat and of an alarm: those the web page reads from the
 * vocabulary of the capabilities, written here because that table is too large for the phone.
 */
import type { Mode } from '../../dashboards/model/alarm-modes'

export const CLIMATE_ICONS: Readonly<Record<string, string>> = {
  off: 'power-off',
  heat: 'flame',
  cool: 'snowflake',
  auto: 'thermometer',
}

export const ALARM_ICONS: Readonly<
  Record<Mode, { readonly state: string; readonly icon: string }>
> = {
  disarmed: { state: 'disarmed', icon: 'shield-off' },
  home: { state: 'armed_home', icon: 'house' },
  night: { state: 'armed_night', icon: 'moon' },
  away: { state: 'armed_away', icon: 'shield-check' },
  vacation: { state: 'armed_vacation', icon: 'plane' },
  custom_bypass: { state: 'armed_custom_bypass', icon: 'shield-half' },
}
