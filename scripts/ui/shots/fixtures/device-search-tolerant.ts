/**
 * The device picker's search over an invented home, answered by the hub's OWN `searchDevices`
 * (planning#1713), so a shot shows what the hub would list for a query. Shoot it with
 *   --route "/device-value-picker-preview?variant=popover" --fixtures device-search-tolerant
 */
import type { DeviceInfo, DeviceSearchInput } from '@dominevo/types'
import { DeviceRole, DeviceType, deviceKindNames } from '@dominevo/types'
import italian from '../../../../packages/types/i18n/vocab/it.json'
import { searchDevices } from '../../../../packages/system/src/builtins/device-manager/device-search'
import { defineFixtures } from './_define'

function device(
  id: number,
  name: string,
  type: DeviceType,
  location: string,
  role?: DeviceRole,
): DeviceInfo {
  return {
    id,
    stableId: `demo-${String(id)}`,
    addonId: 'demo',
    type,
    name,
    location,
    disabled: false,
    parentDeviceId: null,
    online: true,
    features: [],
    isCamera: type === DeviceType.Camera,
    config: {},
    integrationId: 'demo',
    ...(role !== undefined ? { role } : {}),
  }
}

const FLEET: readonly DeviceInfo[] = [
  device(1, 'Porta ingresso', DeviceType.Sensor, 'Ingresso', DeviceRole.ContactSensor),
  device(2, 'Finestra cucina', DeviceType.Sensor, 'Cucina', DeviceRole.ContactSensor),
  device(3, 'Ingresso', DeviceType.Light, 'Ingresso'),
  device(4, 'Portone', DeviceType.Lock, 'Ingresso'),
  device(5, 'Corridoio', DeviceType.Sensor, 'Corridoio', DeviceRole.MotionSensor),
  device(6, 'Telecamera giardino', DeviceType.Camera, 'Giardino'),
]

const ITALIAN: ReadonlyMap<string, string> = new Map(Object.entries(italian))

export default defineFixtures({
  area: 'device-search-tolerant',
  description: 'The device picker over an invented home, ranked by the real hub search',
  handlers: {
    'deviceManager.search': (input: DeviceSearchInput) =>
      searchDevices(
        {
          listDevices: async () => FLEET,
          boundCaps: async (ids) => new Map(ids.map((id) => [id, ['temperature-sensor']])),
          fieldsOf: () => null,
          readStatus: async () => ({}),
          listAreas: async () => [],
          integrationLabels: async () => new Map([['demo', 'Demo hub']]),
          kindNames: (type, role) => deviceKindNames(type, role, [(_ns, key) => ITALIAN.get(key)]),
          logger: { warn: () => undefined },
        },
        input,
      ),
  },
})
