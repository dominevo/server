/**
 * Dimmable lights that are OFF but still hold a level: the row and hero sliders keep the last
 * level in the muted tone, never the active fill (planning#1492). Invented data.
 * `--fixtures devices-light-off --route /devices` or `--route /devices/<id>`
 * (991 off at 70 %, 992 on at 70 %, 993 switch not reported at 70 %).
 */
import { wireHeroModel } from './_hero-wire.ts'
import { defineFixtures } from './_define'
import { NOW } from './_time'

const ADDON = 'provider-homeassistant'

const device = (id: number, name: string) => ({
  id,
  stableId: `light-${id}`,
  addonId: ADDON,
  type: 'light',
  name,
  location: 'Studio',
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  features: [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

const DEVICES = [
  device(991, 'Lampada lettura'),
  device(992, 'Lampada divano'),
  device(993, 'Faro giardino'),
]

const CAPS = ['switch', 'brightness', 'device-status'] as const

const brightness = { level: 70, lastChangedAt: 0 }
const SLICES: Record<number, Record<string, unknown>> = {
  991: { switch: { on: false, lastChangedAt: 0 }, brightness },
  992: { switch: { on: true, lastChangedAt: 0 }, brightness },
  993: { brightness },
}

export default defineFixtures({
  area: 'devices-light-off',
  description:
    'Dimmable lights off / on / unknown at the same level: the slider tone follows power',
  handlers: {
    'integrations.list': [
      {
        id: 'int_ha',
        addonId: ADDON,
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
      entries: CAPS.map((capName) => ({
        capName,
        kind: 'native' as const,
        providerAddonId: ADDON,
        providerNodeId: 'hub',
        nativeAddonId: ADDON,
      })),
    }),
    'deviceState.getSnapshot': (i: { deviceId?: number }) => SLICES[i.deviceId ?? 0] ?? {},
    'deviceState.getCapSlice': (i: { deviceId?: number; capName?: string }) =>
      SLICES[i.deviceId ?? 0]?.[i.capName ?? ''] ?? null,
    'heroLayout.getHeroModel': (i: { deviceId?: number; canActuate?: boolean }) => {
      const found = DEVICES.find((d) => d.id === i.deviceId)
      if (found === undefined) return null
      return wireHeroModel({
        device: { id: found.id, type: found.type, role: null, name: found.name, online: true },
        caps: CAPS,
        features: [],
        slices: SLICES[found.id] ?? {},
        now: NOW,
        remoteCommands: null,
        access: { canActuate: i.canActuate ?? true },
      })
    },
    'heroLayout.getRowModels': (i: { deviceIds?: readonly number[] }) =>
      (i.deviceIds ?? []).map(() => null),
    'tags.list': [],
  },
})
