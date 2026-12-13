/**
 * device-logs-model — the device Logs tab's read, pure: the device's own lines of the hub log, by the
 * tag every device log line carries. A container's lines are tagged with `containerDeviceId` (its
 * children log under it), every other device's with `deviceId`: the same query as the web page.
 */
import type { SystemLogLevel } from '../../system/system-schemas.js'
import { TYPE_CONTAINER } from './device-header-model.js'

/** How many lines one read asks for, as the web device log does. */
export const DEVICE_LOG_LIMIT = 50

export interface DeviceLogTags {
  readonly deviceId?: number
  readonly containerDeviceId?: number
}
export interface DeviceLogQueryInput {
  readonly level: SystemLogLevel
  readonly limit: number
  readonly tags: DeviceLogTags
}

export function deviceLogQueryInput(
  deviceId: number,
  type: string,
  level: SystemLogLevel,
): DeviceLogQueryInput {
  return {
    level,
    limit: DEVICE_LOG_LIMIT,
    tags: type === TYPE_CONTAINER ? { containerDeviceId: deviceId } : { deviceId },
  }
}
