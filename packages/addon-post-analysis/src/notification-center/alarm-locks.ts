/**
 * The centre's half of the alarm's lock keeper (D1296): which devices a mode covers is the rule
 * set's answer, what they are is the directory's, and the command takes the one actuation seam.
 */
import { DeviceType, type SensorEvent } from '@dominevo/types'
import type { AlarmArmHost } from './alarm-arm.js'
import { alarmCoveredDevices } from './alarm/alarm-arm-guard.js'
import { alarmLockChangeFromSensorEvent } from './alarm/alarm-lock-reading.js'
import type { NcAlarmLockPorts } from './alarm/alarm-panel-device.js'
import type { NcAlarmPanelPort } from './index.js'

export function alarmLockPorts(
  host: Pick<
    AlarmArmHost,
    'actuateWithAttribution' | 'alarmPanel' | 'deps' | 'deviceDirectory' | 'rules'
  >,
): NcAlarmLockPorts {
  return {
    covered: (mode) => {
      const panel = host.alarmPanel
      if (panel === null) return []
      return alarmCoveredDevices(host.rules.list(), panel.deviceId, mode).map((deviceId) => {
        const type = host.deviceDirectory.get(deviceId)?.type
        if (type === undefined) return { deviceId, kind: 'unplaced' }
        return { deviceId, kind: type === DeviceType.Lock ? 'lock' : 'other' }
      })
    },
    read: async (deviceId) => (await host.deps.readAlarmLock?.(deviceId)) ?? null,
    lock: (deviceId) =>
      host.actuateWithAttribution({
        deviceId,
        cap: 'lock-control',
        method: 'lock',
        args: { deviceId },
      }),
  }
}

/**
 * Hand a lock's (or its contact's) event to the panel's keeper — BEFORE the event is evaluated,
 * so a door that opens ends the window in which the lock's moves are the alarm's own.
 */
export function observeLockEvent(
  panel: Pick<NcAlarmPanelPort, 'observeLock'> | null,
  event: SensorEvent,
): void {
  const change = alarmLockChangeFromSensorEvent(event.kind, event.value)
  if (change !== null) panel?.observeLock(event.sourceDeviceId, change, event.timestamp)
}
