/**
 * The devices list and a Zigbee device page with `lastSeenAt` on the rows: one
 * seen moments ago, one an hour ago, one days ago, one offline, one with no
 * value at all (unknown). Load with `devices-family` first
 * (`--fixtures devices-family,devices-last-seen --route /devices`;
 * the page is `/devices/9100`). Invented.
 */
import family from './devices-family'
import { defineFixtures } from './_define'
import { D, H, MINUTE, NOW } from './_time'

const Z2M = 'provider-zigbee2mqtt'

const zigbee = (
  id: number,
  name: string,
  stableId: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  stableId,
  addonId: Z2M,
  type: 'sensor',
  name,
  location: null,
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  features: [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: { manufacturer: 'Acme', model: 'TS-100' },
  ...extra,
})

const EXTRA = [
  zigbee(9100, 'Hallway motion', 'z2m-hallway', { lastSeenAt: NOW - 3 * MINUTE }),
  zigbee(9101, 'Garage door', 'z2m-garage', { lastSeenAt: NOW - H }),
  zigbee(9102, 'Cellar leak', 'z2m-cellar', { lastSeenAt: NOW - 4 * D, online: false }),
  zigbee(9103, 'Attic thermometer', 'z2m-attic'),
]

const base = (path: string): ((i: unknown) => unknown) => {
  const h = family.handlers[path]
  return typeof h === 'function' ? (i: unknown): unknown => h(i) : (): unknown => h
}

export default defineFixtures({
  area: 'devices-last-seen',
  description: 'Devices list and a Zigbee device page whose rows carry lastSeenAt (or none)',
  handlers: {
    'deviceManager.listAll': (i: unknown) => {
      const rows = base('deviceManager.listAll')(i)
      return [...(Array.isArray(rows) ? rows : []), ...EXTRA]
    },
    'deviceManager.getDevice': (i: { deviceId?: number }) =>
      EXTRA.find((d) => d.id === i.deviceId) ?? base('deviceManager.getDevice')(i),
  },
})
