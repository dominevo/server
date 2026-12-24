/**
 * May this person put these devices on this dashboard? (planning#765, contract 11a and 12e)
 *
 * Judged is every RISE between the stored document and the next one, not only an added id: a level
 * that goes from view to command, a camera or a chart that starts naming the device. Otherwise an
 * editor who reaches a lock only through a camera widget could turn that widget into a tile and
 * command it.
 *
 * The owner needs only to SEE the device, because what a dashboard opens is capped at the owner's
 * own live reach. Anybody else needs the exact right for each rise, whatever the owner holds.
 */
import type { DashboardDeviceUse, DashboardRefused } from '@dominevo/types'
import type { PersonDeviceReach } from './device-reach.js'

export type DeviceUses = ReadonlyMap<number, DashboardDeviceUse>

/** The rights that rose on one device. All false = the device is new and only looked at. */
export interface DeviceRise {
  readonly deviceId: number
  readonly command: boolean
  readonly camera: boolean
  readonly chart: boolean
}

export function risesBetween(stored: DeviceUses, next: DeviceUses): readonly DeviceRise[] {
  return [...next].flatMap(([deviceId, use]) => {
    const before = stored.get(deviceId)
    const rise: DeviceRise = {
      deviceId,
      command: use.level === 'command' && before?.level !== 'command',
      camera: use.camera && before?.camera !== true,
      chart: use.chart && before?.chart !== true,
    }
    return before === undefined || rise.command || rise.camera || rise.chart ? [rise] : []
  })
}

function holdsEveryRight(rise: DeviceRise, reach: PersonDeviceReach): boolean {
  const { deviceId } = rise
  return (
    (!rise.command || reach.mayCommand(deviceId)) &&
    (!rise.camera || reach.mayWatch(deviceId)) &&
    (!rise.chart || reach.mayChart(deviceId))
  )
}

/** The refusal of a set of rises, or `null`. An unseen device is named before a missing right. */
export function refusalOf(
  rises: readonly DeviceRise[],
  reach: PersonDeviceReach,
  isOwner: boolean,
): DashboardRefused | null {
  const unseen = rises.filter((rise) => !reach.sees(rise.deviceId))
  if (unseen.length > 0) {
    return {
      status: 'refused',
      code: 'device-not-visible',
      deviceIds: unseen.map((rise) => rise.deviceId),
    }
  }
  if (isOwner) return null
  const lacking = rises.filter((rise) => !holdsEveryRight(rise, reach))
  if (lacking.length === 0) return null
  return {
    status: 'refused',
    code: 'device-not-allowed',
    deviceIds: lacking.map((rise) => rise.deviceId),
  }
}
