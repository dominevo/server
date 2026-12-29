import type { HmDevice } from 'nodehomematic'
import { homematicFacades } from '../homematic-facade-resolver.js'
import type { HmStateReading } from './hm-reach-watch.js'

/** The sabotage contact of a device, by the names the CCU gives it. */
const SABOTAGE_PARAMS: ReadonlySet<string> = new Set(['SABOTAGE', 'ERROR_SABOTAGE'])

function sabotageUnread(device: HmDevice, integrationId: string): boolean {
  return device.channels
    .flatMap((channel) => channel.dataPoints)
    .filter((point) => SABOTAGE_PARAMS.has(point.parameter.toUpperCase()))
    .some(
      (point) => point.value === null || homematicFacades.isUnconfirmed(integrationId, point.id),
    )
}

/**
 * The state of a device as a whole: its sabotage contact, and the state it shows itself when it is
 * folded into its actuator (`own`). A contact nobody can vouch for is never taken as "not opened".
 */
export function deviceStateReading(
  integrationId: string,
  own: HmStateReading | null,
): HmStateReading {
  return {
    stateUnread: (device) =>
      own?.stateUnread(device) === true || sabotageUnread(device, integrationId),
    saysUnknown: (news) =>
      own?.saysUnknown(news) === true ||
      (news.value === null && SABOTAGE_PARAMS.has(news.parameter.toUpperCase())),
  }
}
