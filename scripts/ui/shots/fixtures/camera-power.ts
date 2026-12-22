/**
 * A mains camera (`/devices/101`) whose power comes through a smart switch: the
 * `power-source` binding, its status and the three actions. Load before
 * `camera-card` (`--fixtures camera-power,camera-card,camera,history`: the first area wins).
 */
import cameraCardArea from './camera-card'
import { defineFixtures } from './_define'

const run = (path: string, input: unknown): unknown => {
  const h = cameraCardArea.handlers[path]
  return typeof h === 'function' ? (h as (x: unknown) => unknown)(input) : h
}

export default defineFixtures({
  area: 'camera-power',
  description: 'Camera 101 powered through a smart switch: status plus power on / off / restart',
  handlers: {
    'deviceManager.getBindings': (i: { deviceId?: number }) => {
      const base = run('deviceManager.getBindings', i) as {
        deviceId: number
        entries: readonly unknown[]
      }
      return i.deviceId === 101
        ? {
            ...base,
            entries: [
              ...base.entries,
              {
                capName: 'power-source',
                kind: 'native' as const,
                providerAddonId: 'power-source',
                providerNodeId: 'hub',
                nativeAddonId: 'power-source',
              },
            ],
          }
        : base
    },
    'powerSource.getStatus': {
      linked: true,
      switchDeviceId: 990,
      switchName: 'Wall plug',
      switchOn: true,
      switchOnline: true,
      switchSettable: true,
      restartInProgress: false,
      offSeconds: 20,
    },
    // Turn off is refused (the switch is offline); restart is accepted.
    'mut:powerSource.powerOff': {
      accepted: false,
      reason: 'switch-offline',
      message: 'The switch Wall plug is offline',
    },
    'mut:powerSource.powerOn': { accepted: true },
    'mut:powerSource.forceRestart': { accepted: true },
  },
})
