/**
 * The Devices table: two instances of one integration addon ("Casa", "Homehub"
 * of Reolink), a second addon, roles and mixed types. The slim listing carries
 * no `metadata` (as the hub does); a full listing of named ids carries it.
 * `--fixtures devices-table-rework --route /devices`. Invented.
 */
import { defineFixtures } from './_define'
import { tagHandlers } from './_tags'

const REOLINK = 'provider-reolink'
const HIK = 'provider-hikvision'

const row = (
  id: number,
  name: string,
  type: string,
  addonId: string,
  integrationId: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  stableId: `dev-${id}`,
  addonId,
  integrationId,
  type,
  name,
  location: null,
  disabled: false,
  parentDeviceId: null,
  role: null,
  online: true,
  probed: true,
  features: ['rebootable'],
  isCamera: type === 'camera',
  config: {},
  secretConfigPaths: [],
  metadata: null as Record<string, unknown> | null,
  ...extra,
})

const HARDWARE: Readonly<Record<number, Record<string, unknown>>> = {
  7101: { manufacturer: 'Reolink', model: 'RLC-811A' },
  7102: { manufacturer: 'Reolink', model: 'Doorbell PoE' },
  7103: { manufacturer: 'Reolink', model: 'Argus 3 Pro' },
  7104: { manufacturer: 'Hikvision', model: 'DS-2CD2186G2-ISU' },
  7105: { manufacturer: 'Hikvision', model: 'DS-2DE3A404' },
}

const FLEET = [
  row(7101, 'Ingresso', 'camera', REOLINK, 'int_casa'),
  row(7102, 'Campanello', 'doorbell', REOLINK, 'int_casa'),
  row(7103, 'Giardino', 'camera', REOLINK, 'int_homehub'),
  row(7104, 'Garage', 'camera', HIK, 'int_hik'),
  row(7105, 'Cortile PTZ', 'camera', HIK, 'int_hik', { online: false }),
  row(7106, 'Sirena garage', 'siren', HIK, 'int_hik', { role: 'alarm-siren' }),
  row(7107, 'Luce portico', 'light', REOLINK, 'int_casa', { role: 'floodlight' }),
]

export default defineFixtures({
  area: 'devices-table-rework',
  description: 'Devices table with two instances of one addon, roles, types and hardware metadata',
  handlers: {
    ...tagHandlers,
    'integrations.list': [
      { id: 'int_casa', addonId: REOLINK, name: 'Casa', enabled: true, processState: 'running' },
      {
        id: 'int_homehub',
        addonId: REOLINK,
        name: 'Homehub',
        enabled: true,
        processState: 'running',
      },
      {
        id: 'int_hik',
        addonId: HIK,
        name: 'Hikvision garage',
        enabled: true,
        processState: 'running',
      },
    ],
    'integrations.getAvailableTypes': [
      {
        addonId: REOLINK,
        name: 'Reolink',
        description: '',
        iconUrl: null,
        color: '#000000',
        instanceMode: 'multi',
        mode: 'account',
        discoveryMode: 'none',
        kind: 'device-provider',
      },
      {
        addonId: HIK,
        name: 'Hikvision',
        description: '',
        iconUrl: null,
        color: '#000000',
        instanceMode: 'multi',
        mode: 'account',
        discoveryMode: 'none',
        kind: 'device-provider',
      },
    ],
    'addons.list': [REOLINK, HIK].map((id) => ({ manifest: { id, name: id }, state: 'running' })),
    'deviceManager.listAll': (i: { projection?: string; deviceIds?: number[] }) =>
      FLEET.filter((d) => i.deviceIds === undefined || i.deviceIds.includes(d.id)).map((d) =>
        i.projection === 'full' && HARDWARE[d.id] !== undefined
          ? { ...d, metadata: HARDWARE[d.id] ?? null }
          : d,
      ),
    'deviceManager.getDevice': (i: { deviceId?: number }) =>
      FLEET.find((d) => d.id === i.deviceId) ?? null,
    'deviceManager.getChildren': () => [],
  },
})
