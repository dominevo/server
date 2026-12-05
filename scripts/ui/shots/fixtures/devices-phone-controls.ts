/**
 * The devices table on a phone: long names, a fan (switch + speed + mode), a mower (mow /
 * pause / dock + battery) and a plain sensor. A list row is one line with the minimum
 * essential control (planning#948). Invented data.
 * `--fixtures devices-phone-controls --route /devices`.
 */
import { defineFixtures } from './_define'

const device = (id: number, name: string, type: string, role: string | null = null) => ({
  id,
  stableId: `phone-${id}`,
  addonId: 'provider-homeassistant',
  type,
  name,
  location: 'Studio',
  disabled: false,
  parentDeviceId: null,
  role,
  online: true,
  probed: true,
  features: type === 'fan' ? ['fan-speed', 'fan-preset'] : [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

const DEVICES = [
  device(961, 'Ecowitt Gateway — temp-sensor-ch1', 'sensor'),
  device(962, 'Ventilatore studio con nome molto lungo', 'fan'),
  device(963, 'Robot tagliaerba giardino posteriore', 'lawn-mower'),
]

const bind = (caps: readonly string[]) =>
  caps.map((capName) => ({
    capName,
    kind: 'native' as const,
    providerAddonId: 'provider-homeassistant',
    providerNodeId: 'hub',
    nativeAddonId: 'provider-homeassistant',
  }))

const SLICES: Record<number, Record<string, unknown>> = {
  962: {
    switch: { on: true, lastChangedAt: 1_700_000_000_000 },
    fanControl: {
      speed: 88,
      preset: 'normal',
      availablePresets: ['normal', 'sleep', 'natural'],
      percentageStep: 1,
      oscillating: false,
    },
  },
  963: {
    lawnMowerControl: { activity: 'mowing', batteryLevel: 89 },
  },
}
const CAPS: Record<number, readonly string[]> = {
  962: ['switch', 'fan-control', 'device-status'],
  963: ['lawn-mower-control', 'device-status'],
}

export default defineFixtures({
  area: 'devices-phone-controls',
  description: 'Devices table: long names, a fan and a mower row on a phone',
  handlers: {
    'integrations.list': [
      {
        id: 'int_ha',
        addonId: 'provider-homeassistant',
        name: 'MQTT Discovery',
        enabled: true,
        processState: 'running',
      },
    ],
    'deviceManager.listAll': DEVICES,
    'deviceManager.getDevice': (i: { deviceId?: number }) =>
      DEVICES.find((d) => d.id === i.deviceId) ?? null,
    'deviceManager.getChildren': [],
    'deviceManager.getBindings': (i: { deviceId?: number }) => ({
      deviceId: i.deviceId ?? 0,
      entries: bind(CAPS[i.deviceId ?? 0] ?? ['device-status']),
    }),
    'deviceState.getSnapshot': (i: { deviceId?: number }) => SLICES[i.deviceId ?? 0] ?? {},
    'deviceState.getCapSlice': (i: { deviceId?: number; capName?: string }) => {
      const slice = SLICES[i.deviceId ?? 0]
      const key = (i.capName ?? '').replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())
      return slice?.[key] ?? {}
    },
    'heroLayout.getRowModels': (i: { deviceIds?: readonly number[] }) =>
      (i.deviceIds ?? []).map(() => null),
    'tags.list': [],
  },
})
