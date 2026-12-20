/**
 * The Places page (`/system/settings?tab=places`) and the owner card of a device page. Three invented places
 * around example coordinates; users are invented. The map tiles are not fetched (no network in a
 * shots run), so the map area draws its empty background. `--fixtures places,sensor-card --route
 * "/devices/1501"` shows the owner card on a device that has an owner (1501 is owned by `ann`).
 * Load alone for the page: `--fixtures places --route "/system/settings?tab=places"`.
 */
import { defineFixtures } from './_define'
import sensorCard from './sensor-card'

const sensorDevice = sensorCard.handlers['deviceManager.getDevice']
const sensorDevices = sensorCard.handlers['deviceManager.listAll']

const USERS = [
  {
    id: 'usr_ann',
    username: 'ann',
    isAdmin: false,
    scopes: [],
    totpEnabled: false,
    hasPassword: true,
  },
  {
    id: 'usr_bob',
    username: 'bob',
    isAdmin: false,
    scopes: [],
    totpEnabled: false,
    hasPassword: true,
  },
]

export default defineFixtures({
  area: 'places',
  description:
    'Places page: three places on example coordinates; two invented users for the owner card',
  handlers: {
    'places.list': [
      { id: 'pl_office', name: 'Office', latitude: 45.4642, longitude: 9.19, radiusM: 200 },
      { id: 'pl_gym', name: 'Gym', latitude: 45.4701, longitude: 9.1822, radiusM: 120 },
      { id: 'pl_school', name: 'School', latitude: 45.4583, longitude: 9.2011, radiusM: 150 },
    ],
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
    'userManagement.listUsers': USERS,
    'sharing.listGrants': [
      {
        resource: { kind: 'device', id: '1501' },
        userId: 'usr_bob',
        grantedBy: 'usr_ann',
        grantedAt: 1_700_000_000_000,
      },
    ],
    // Device 1501 of `sensor-card`, owned by ann: the owner card then shows its Share button.
    'deviceManager.getDevice': (i: { deviceId?: number }) => {
      const device = typeof sensorDevice === 'function' ? sensorDevice(i) : null
      return device !== null && typeof device === 'object' && i.deviceId === 1501
        ? { ...device, ownerUserId: 'usr_ann' }
        : device
    },
    // The same owner on the list rows: a name that wraps on a phone (1501) and one that does not
    // (1504), so the Devices table shows the account beside both.
    'deviceManager.listAll': Array.isArray(sensorDevices)
      ? sensorDevices.map((d: unknown) =>
          d !== null && typeof d === 'object' && 'id' in d && (d.id === 1501 || d.id === 1504)
            ? { ...d, ownerUserId: 'usr_ann' }
            : d,
        )
      : [],
    'deviceManager.setOwner': null,
  },
})
