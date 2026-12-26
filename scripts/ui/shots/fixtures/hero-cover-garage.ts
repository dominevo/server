/**
 * Model-driven hero of a garage door: `/devices/973` "Garage door", open at 40 % with a tilt, whose
 * movements ask first, there and on its row in `/devices`. Its history is cut to its newest points
 * and has one series kept for administrators. Load with `hero-model`
 * BEFORE `helpers` (`--fixtures hero-model,hero-cover-garage,helpers`).
 */
import { DeviceFeature, DeviceRole } from '../../../../packages/types/src/device/device-type.ts'
import { defineFixtures } from './_define'
import { wireHeroModel } from './_hero-wire.ts'
import { NOW } from './_time'
import helpersArea from './helpers'

const ADDON = 'provider-homeassistant'
const ID = 973
const FEATURES = [DeviceFeature.CoverPositionable, DeviceFeature.CoverTilt]
const DEVICE = {
  id: ID,
  stableId: 'cover.garage_door',
  addonId: ADDON,
  type: 'cover',
  name: 'Garage door',
  location: 'Garage',
  disabled: false,
  parentDeviceId: null,
  role: DeviceRole.CoverGarage,
  online: true,
  probed: true,
  features: FEATURES,
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
}
const SLICES: Readonly<Record<string, unknown>> = {
  cover: { state: 'open', position: 40, tiltPosition: 30, lastChangedAt: NOW },
  'device-status': { online: true, lastChangedAt: NOW },
}
const HOUR = 3_600_000
const series = (key: string, displayName: string, over: Readonly<Record<string, unknown>>) => ({
  key,
  scope: '',
  unit: null,
  displayName,
  source: 'cap',
  values: null,
  firstTs: NOW - 24 * HOUR,
  lastTs: NOW,
  ...over,
})

const base = (path: string): ((i: unknown) => unknown) => {
  const h = helpersArea.handlers[path]
  return typeof h === 'function' ? (i: unknown) => (h as (x: unknown) => unknown)(i) : () => h
}
const ours = (id: number | undefined): boolean => id === ID

export default defineFixtures({
  area: 'hero-cover-garage',
  description: 'Model-driven hero: a garage door (973) whose sliders ask before they move',
  handlers: {
    'deviceManager.listAll': (i: unknown) => [
      ...(base('deviceManager.listAll')(i) as unknown[]),
      DEVICE,
    ],
    'deviceManager.getDevice': (i: { deviceId?: number }) =>
      ours(i.deviceId) ? DEVICE : base('deviceManager.getDevice')(i),
    'deviceManager.getBindings': (i: { deviceId?: number }) =>
      ours(i.deviceId)
        ? {
            deviceId: ID,
            entries: Object.keys(SLICES).map((capName) => ({
              capName,
              kind: 'native' as const,
              providerAddonId: ADDON,
              providerNodeId: 'hub',
              nativeAddonId: ADDON,
            })),
          }
        : base('deviceManager.getBindings')(i),
    'heroLayout.getHeroModel': (i: { deviceId?: number; canActuate?: boolean }) =>
      ours(i.deviceId)
        ? wireHeroModel({
            device: {
              id: ID,
              type: DEVICE.type,
              role: DEVICE.role,
              name: DEVICE.name,
              online: true,
            },
            caps: Object.keys(SLICES),
            features: FEATURES,
            slices: SLICES,
            now: NOW,
            remoteCommands: null,
            access: { canActuate: i.canActuate !== false },
          })
        : null,
    'coreBlocks.getCustomization': { state: 'loaded', view: null },
    'deviceManager.getChildren': [],
    'preferences.get': { rows: [] },
    'deviceState.getSnapshot': (i: { deviceId?: number }) =>
      ours(i.deviceId) ? SLICES : base('deviceState.getSnapshot')(i),
    'deviceState.getCapSlice': (i: { deviceId?: number; capName?: string }) =>
      ours(i.deviceId) ? (SLICES[i.capName ?? ''] ?? {}) : base('deviceState.getCapSlice')(i),
    'deviceHistory.listSeries': [
      series('cap:cover.position', 'Position', { kind: 'gauge', unit: '%' }),
      series('cap:enum-sensor.value', 'Last opened by', { kind: 'enum', wordsWithheld: true }),
    ],
    'deviceHistory.queryMany': (i: { items: readonly unknown[]; to: number }) => ({
      results: i.items.map(() => ({
        ok: true,
        result: {
          resolution: 'raw',
          // The chart says that only the most recent part is drawn.
          truncated: true,
          series: [
            {
              scope: '',
              before: null,
              derivedFrom: null,
              points: [0, 100, 40].map((value, n) => ({
                t: i.to - (20 - n * 8) * HOUR,
                samples: 1,
                mean: value,
                twMean: null,
                min: value,
                max: value,
                last: value,
                delta: null,
                state: null,
                states: null,
              })),
            },
          ],
        },
      })),
    }),
    'deviceRuns.listRuns': { runs: [], nextCursor: null },
  },
})
