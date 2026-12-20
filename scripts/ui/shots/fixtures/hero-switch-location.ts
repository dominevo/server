/**
 * Two vehicles, drawn by the model-driven hero card (a vehicle has no device card of its own):
 * `/devices/975` "Family car" has a `location` binding, so its hero card shows the location
 * button; `/devices/976` "Spare car" has none, so it shows no button. Load with
 * `--fixtures hero-model,hero-switch-location,helpers`. A fix five minutes old at example
 * coordinates inside the example place "Office".
 */
import { wireHeroModel } from './_hero-wire.ts'
import helpersArea from './helpers'
import { defineFixtures } from './_define'
import { NOW } from './_time'

const ADDON = 'provider-homeassistant'
const WITH_LOCATION = 975
const WITHOUT_LOCATION = 976
/** Has a location binding but no hero model: the host's fallback card is drawn. */
const FALLBACK_WITH_LOCATION = 977

function vehicle(id: number, name: string, ownerUserId?: string) {
  return {
    ...(ownerUserId === undefined ? {} : { ownerUserId }),
    id,
    stableId: `device_tracker.car_${String(id)}`,
    addonId: ADDON,
    type: 'vehicle',
    name,
    location: 'Garage',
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
  }
}

const DEVICES = [
  // Owned by `usr_ann` of the `places` area: the location dialog then names the account.
  vehicle(WITH_LOCATION, 'Family car', 'usr_ann'),
  vehicle(WITHOUT_LOCATION, 'Spare car'),
  vehicle(FALLBACK_WITH_LOCATION, 'Fallback car'),
]
const deviceOf = (id: number | undefined) => DEVICES.find((d) => d.id === id)

const SLICES: Readonly<Record<string, unknown>> = {
  'device-status': { online: true, lastChangedAt: NOW },
  battery: { level: 82, charging: 'none', sleeping: false, lastUpdated: NOW },
}
const capsOf = (id: number | undefined): readonly string[] =>
  id === WITH_LOCATION || id === FALLBACK_WITH_LOCATION
    ? [...Object.keys(SLICES), 'location']
    : Object.keys(SLICES)

const base = (path: string): ((i: unknown) => unknown) => {
  const h = helpersArea.handlers[path]
  return typeof h === 'function' ? (i: unknown) => (h as (x: unknown) => unknown)(i) : () => h
}
const FIX_AT = NOW - 5 * 60_000

export default defineFixtures({
  area: 'hero-switch-location',
  description:
    'Two vehicles on the hero card: 975 has a location binding (button shown), 976 has none',
  handlers: {
    'deviceManager.listAll': (i: unknown) => [
      ...(base('deviceManager.listAll')(i) as unknown[]),
      ...DEVICES,
    ],
    'deviceManager.getDevice': (i: { deviceId?: number }) =>
      deviceOf(i.deviceId) ?? base('deviceManager.getDevice')(i),
    'deviceManager.getBindings': (i: { deviceId?: number }) =>
      deviceOf(i.deviceId) === undefined
        ? base('deviceManager.getBindings')(i)
        : {
            deviceId: i.deviceId,
            entries: capsOf(i.deviceId).map((capName) => ({
              capName,
              kind: 'native' as const,
              providerAddonId: ADDON,
              providerNodeId: 'hub',
              nativeAddonId: ADDON,
            })),
          },
    'heroLayout.getHeroModel': (i: { deviceId?: number; canActuate?: boolean }) => {
      const device = deviceOf(i.deviceId)
      if (device === undefined || device.id === FALLBACK_WITH_LOCATION) return null
      return wireHeroModel({
        device: {
          id: device.id,
          type: device.type,
          role: device.role,
          name: device.name,
          online: true,
        },
        caps: capsOf(device.id),
        features: [],
        slices: SLICES,
        now: NOW,
        remoteCommands: null,
        access: { canActuate: i.canActuate !== false },
      })
    },
    'coreBlocks.getCustomization': { state: 'loaded', view: null },
    'deviceManager.getChildren': [],
    'powerSource.getStatus': {
      linked: false,
      switchDeviceId: null,
      switchName: null,
      switchOn: null,
      switchOnline: null,
      restartInProgress: false,
      offSeconds: 0,
    },
    'preferences.get': { rows: [] },
    'deviceState.getSnapshot': (i: { deviceId?: number }) =>
      deviceOf(i.deviceId) === undefined ? base('deviceState.getSnapshot')(i) : SLICES,
    'deviceState.getCapSlice': (i: { deviceId?: number; capName?: string }) =>
      deviceOf(i.deviceId) === undefined
        ? base('deviceState.getCapSlice')(i)
        : (SLICES[i.capName ?? ''] ?? {}),
    'location.getStatus': {
      latitude: 45.4642,
      longitude: 9.19,
      accuracy: 25,
      heading: null,
      speed: null,
      fixAt: FIX_AT,
      lastChangedAt: FIX_AT,
    },
    'places.list': [
      {
        id: 'pl_office',
        name: 'Office',
        latitude: 45.4642,
        longitude: 9.19,
        radiusM: 200,
      },
    ],
    'places.getMembership': {
      placeIds: ['pl_office'],
      lastFixAt: FIX_AT,
      presence: 'Office',
    },
    'mapProvider.getMapConfig': {
      tileUrlTemplate: 'https://tiles.example.com/{z}/{x}/{y}.png',
      attribution: 'Example tiles',
      maxZoom: 19,
      tileSizePx: 256,
    },
    'geocoder.getStatus': { enabled: true, host: 'geocoder.example.com' },
    'geocoder.reverse': {
      state: 'found',
      address: { displayName: 'Via Roma 1, Milano', locality: 'Milano', country: 'Italia' },
    },
  },
})
