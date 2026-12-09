/**
 * Two select-control accessories of the camera fixture's `/devices/101`: 1837 reads
 * "Comfort", 1838 has not read its value yet. Load it BEFORE the others:
 * `--fixtures control-select-child,hero-siren-child,camera,hero-model,hero-siren,helpers`.
 * Invented.
 */
import camera from './camera'
import { defineFixtures } from './_define'
import heroSirenChild from './hero-siren-child'
import heroModel from './hero-model'
import { wireHeroModel, wireHeroRow } from './_hero-wire.ts'
import { NOW } from './_time'

const OPTIONS = ['Eco', 'Comfort', 'Boost']

const control = (id: number, name: string) => ({
  id,
  stableId: `cam-101-select-${id}`,
  addonId: 'provider-zigbee-z2m',
  type: 'control',
  name,
  location: null,
  disabled: false,
  parentDeviceId: 101,
  role: null,
  online: true,
  probed: true,
  features: [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

const DEVICES = [control(1837, 'Operation mode'), control(1838, 'Preset')]
const VALUES: Readonly<Record<number, string>> = { 1837: 'Comfort', 1838: '' }
const deviceOf = (id: number | undefined) => DEVICES.find((d) => d.id === id)
const sliceOf = (id: number) => ({
  kind: 'select',
  value: VALUES[id] ?? '',
  options: OPTIONS,
  lastChangedAt: NOW,
})
const heroInput = (id: number, canActuate: boolean) => ({
  device: {
    id,
    type: 'control',
    role: null,
    name: deviceOf(id)?.name ?? '',
    online: true,
  },
  caps: ['control', 'device-status'],
  features: [],
  slices: { control: sliceOf(id), 'device-status': { online: true, lastChangedAt: NOW } },
  now: NOW,
  remoteCommands: null,
  access: { canActuate },
})

/** What the areas this one sits in front of answer for a device that is not ours. */
const rest = (path: string, input: unknown): unknown => {
  const pick = heroSirenChild.handlers[path] ?? camera.handlers[path] ?? heroModel.handlers[path]
  return typeof pick === 'function' ? (pick as (i: unknown) => unknown)(input) : pick
}
const mine = (id: number | undefined): boolean => deviceOf(id) !== undefined

export default defineFixtures({
  area: 'control-select-child',
  description: 'Camera 101 carries two select-control accessories (1837 Comfort, 1838 unread)',
  handlers: {
    'deviceManager.getChildren': (i: { parentDeviceId?: number }) =>
      i.parentDeviceId === 101 ? DEVICES : [],
    'deviceManager.getDevice': (i: { deviceId?: number }) =>
      deviceOf(i.deviceId) ?? rest('deviceManager.getDevice', i),
    'deviceManager.getBindings': (i: { deviceId?: number }) =>
      mine(i.deviceId)
        ? {
            deviceId: i.deviceId ?? 0,
            entries: ['control', 'device-status'].map((capName) => ({
              capName,
              kind: 'native' as const,
              providerAddonId: 'provider-zigbee-z2m',
              providerNodeId: 'hub',
              nativeAddonId: 'provider-zigbee-z2m',
            })),
          }
        : rest('deviceManager.getBindings', i),
    'deviceState.getSnapshot': (i: { deviceId?: number }) =>
      mine(i.deviceId)
        ? { control: sliceOf(i.deviceId ?? 0), 'device-status': { online: true } }
        : rest('deviceState.getSnapshot', i),
    'deviceState.getCapSlice': (i: { deviceId?: number; capName?: string }) =>
      mine(i.deviceId)
        ? i.capName === 'control'
          ? sliceOf(i.deviceId ?? 0)
          : undefined
        : rest('deviceState.getCapSlice', i),
    'heroLayout.getHeroModel': (i: { deviceId?: number; canActuate?: boolean }) =>
      mine(i.deviceId)
        ? wireHeroModel(heroInput(i.deviceId ?? 0, i.canActuate !== false))
        : rest('heroLayout.getHeroModel', i),
    'heroLayout.getRowModels': (i: { deviceIds?: readonly number[] }) =>
      (i.deviceIds ?? []).map((id) =>
        mine(id)
          ? wireHeroRow(heroInput(id, true))
          : ((
              rest('heroLayout.getRowModels', { ...i, deviceIds: [id] }) as unknown[] | undefined
            )?.[0] ?? null),
      ),
  },
})
