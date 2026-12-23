/**
 * Four personal devices on the model-driven hero card, for the per-role hero art and the
 * location dialog with stays (planning#1383): `/devices/981` a phone that is moving away from a
 * stay, `/devices/982` a tablet resting at a stay, `/devices/983` a watch with no fix,
 * `/devices/984` an e-reader. Load with
 * `--fixtures personal-device-hero,helpers`. 981 answers the dialog with a stay list that
 * covers every address state (found, none, failed, pending), an ongoing stay and a clipped one.
 */

import { defineFixtures } from './_define'
import { wireHeroModel } from './_hero-wire.ts'
import { H, MINUTE, NOW } from './_time'
import helpersArea from './helpers'

const ADDON = 'personal-devices'
const PHONE = 981
const TABLET = 982
const WATCH = 983
const READER = 984

function personal(id: number, name: string, role: string) {
  return {
    ownerUserId: 'usr_ann',
    id,
    stableId: `personal-${String(id)}`,
    addonId: ADDON,
    type: 'personal-device',
    name,
    location: null,
    disabled: false,
    parentDeviceId: null,
    role,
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
  personal(PHONE, 'Ann phone', 'phone'),
  personal(TABLET, 'Living room tablet', 'tablet'),
  personal(WATCH, 'Ann watch', 'watch'),
  personal(READER, 'Bedside reader', 'e-reader'),
]
const deviceOf = (id: number | undefined) => DEVICES.find((d) => d.id === id)

const FIX_AT = NOW - 5 * MINUTE
const SLICES: Readonly<Record<string, unknown>> = {
  'device-status': { online: true, lastChangedAt: NOW },
  battery: { level: 64, charging: 'none', sleeping: false, lastUpdated: NOW },
  'network-link': { kind: 'wifi', quality: 78, lastChangedAt: NOW },
  location: {
    latitude: 45.4642,
    longitude: 9.19,
    accuracy: 25,
    heading: null,
    speed: null,
    fixAt: FIX_AT,
    lastChangedAt: FIX_AT,
  },
}
const NO_FIX = {
  ...SLICES,
  location: {
    ...(SLICES['location'] as object),
    latitude: null,
    longitude: null,
    fixAt: null,
  },
}
const slicesOf = (id: number | undefined): Readonly<Record<string, unknown>> =>
  id === WATCH ? NO_FIX : SLICES
const CAPS = Object.keys(SLICES)

const HOME_STAY = {
  startMs: NOW - 14 * H,
  endMs: NOW - 22 * MINUTE,
  lat: 45.4642,
  lon: 9.19,
  fixCount: 120,
  placeIds: [],
  address: {
    displayName: 'Via Roma 1, Milano',
    locality: 'Milano',
    country: 'Italia',
  },
  addressState: 'found',
  startsBeforeWindow: false,
  endsAfterWindow: false,
}
const STAYS = [
  {
    ...HOME_STAY,
    startMs: NOW - 24 * H,
    startsBeforeWindow: true,
    endMs: NOW - 17 * H,
    fixCount: 90,
  },
  {
    ...HOME_STAY,
    startMs: NOW - 16 * H,
    endMs: NOW - 15 * H,
    lat: 45.4781,
    lon: 9.2272,
    fixCount: 12,
    address: undefined,
    addressState: 'none',
  },
  {
    ...HOME_STAY,
    startMs: NOW - 14 * H,
    endMs: NOW - 9 * H,
    lat: 45.4901,
    lon: 9.1866,
    fixCount: 40,
    address: undefined,
    addressState: 'failed',
  },
  {
    ...HOME_STAY,
    startMs: NOW - 8 * H,
    endMs: NOW - 90 * MINUTE,
    lat: 45.4505,
    lon: 9.1812,
    fixCount: 55,
    address: undefined,
    addressState: 'pending',
  },
  { ...HOME_STAY, startMs: NOW - 70 * MINUTE, endMs: null, fixCount: 30 },
]

const base = (path: string): ((i: unknown) => unknown) => {
  const h = helpersArea.handlers[path]
  return typeof h === 'function' ? (i: unknown) => (h as (x: unknown) => unknown)(i) : () => h
}

export default defineFixtures({
  area: 'personal-device-hero',
  description:
    'Four personal devices (phone, tablet, watch, e-reader) on the hero card, with the 24 h stays of the phone',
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
            entries: CAPS.map((capName) => ({
              capName,
              kind: 'native' as const,
              providerAddonId: ADDON,
              providerNodeId: 'hub',
              nativeAddonId: ADDON,
            })),
          },
    'heroLayout.getHeroModel': (i: { deviceId?: number; canActuate?: boolean }) => {
      const device = deviceOf(i.deviceId)
      if (device === undefined) return null
      return wireHeroModel({
        device: {
          id: device.id,
          type: device.type,
          role: device.role,
          name: device.name,
          online: true,
        },
        caps: CAPS,
        features: [],
        slices: slicesOf(device.id),
        now: NOW,
        remoteCommands: null,
        access: { canActuate: i.canActuate !== false },
        movement:
          device.id === 981
            ? { state: 'moving', fromStay: HOME_STAY, sinceMs: NOW - 22 * MINUTE }
            : undefined,
      })
    },
    'deviceManager.listIdentityLinks': [],
    'notificationRules.listDeviceMutes': { mutedDeviceIds: [] },
    'userManagement.listUsers': [],
    'deviceHistory.listSeries': [],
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
      deviceOf(i.deviceId) === undefined
        ? base('deviceState.getSnapshot')(i)
        : slicesOf(i.deviceId),
    'deviceState.getCapSlice': (i: { deviceId?: number; capName?: string }) =>
      deviceOf(i.deviceId) === undefined
        ? base('deviceState.getCapSlice')(i)
        : (slicesOf(i.deviceId)[i.capName ?? ''] ?? {}),
    'location.getStatus': (i: { deviceId?: number }) => slicesOf(i.deviceId)['location'],
    'personalDeviceApp.listStays': { stays: STAYS, truncated: false },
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
      address: {
        displayName: 'Via Roma 1, Milano',
        locality: 'Milano',
        country: 'Italia',
      },
    },
  },
})
