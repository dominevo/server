/**
 * What a person reaches on their own, answered by the hub's one matcher (planning#765).
 *
 * `local-auth` judges the devices a person puts on a dashboard; the answer must be the one a real
 * call would get, so each right is asked of `authorize` as that person's own session would ask it,
 * over the live device mirror. It is the person's OWN reach: nothing a dashboard derives counts.
 */
import {
  type AuthPrincipal,
  authorize,
  type DeviceScopeLookup,
  type PersonDeviceReachOf,
} from '@dominevo/server/system'
import { ADMIN_SCOPE } from '@dominevo/types'
import { DEVICE_COMMAND_PROBE, DEVICE_VIEW_PROBE } from '../api/trpc/device-access.js'
import { personSessionScopes } from './person-session-scopes.js'

/** A camera widget opens snapshots and live view: the person needs both. */
const CAMERA_PROBES = ['snapshot.getSnapshot', 'webrtcSession.createSession'] as const
/**
 * The series read that names its device. A chart opens `deviceHistory.queryMany`, which has the
 * same tier but hides its device ids inside items, where the device gate cannot see them.
 */
const CHART_PROBE = 'deviceHistory.query'

/**
 * Whether the hub's mirror knows the device and what it hangs from. Ownership is the read that
 * tells: `undefined` is a mirror still cold, or a device just added, and asking has it fetched.
 */
function isKnown(deviceId: number, lookup: DeviceScopeLookup): boolean {
  if (lookup.getType(deviceId) === null) return false
  const chain = [deviceId, ...lookup.getAncestors(deviceId)]
  const { getOwner } = lookup
  return getOwner === undefined || chain.every((id) => getOwner(id) !== undefined)
}

export function personDeviceReachOf(lookup: DeviceScopeLookup): PersonDeviceReachOf {
  return (person) => {
    const principal: AuthPrincipal = {
      subjectId: person.userId,
      scopes: person.isAdmin ? [ADMIN_SCOPE] : personSessionScopes(person.scopes),
      isAdmin: person.isAdmin,
      interactive: true,
    }
    const may = (path: string, deviceId: number): boolean =>
      authorize(principal, { kind: 'procedure', path, input: { deviceId }, lookup }).ok
    return {
      sight: (deviceId) => {
        // An administrator sees every device, known here or not.
        if (!person.isAdmin && !isKnown(deviceId, lookup)) return 'unknown'
        return may(DEVICE_VIEW_PROBE, deviceId) ? 'seen' : 'hidden'
      },
      mayCommand: (deviceId) => may(DEVICE_COMMAND_PROBE, deviceId),
      mayWatch: (deviceId) => CAMERA_PROBES.every((path) => may(path, deviceId)),
      mayChart: (deviceId) => may(CHART_PROBE, deviceId),
    }
  }
}
