/**
 * Build page, the member step of a group helper
 * (`/automations?tab=custom-device&new=helper`, Temperature, a name, Next):
 * the creation fixtures plus temperature sensors in several rooms, one of them
 * a climate unit with a second reading, so the picker has groups to scroll and
 * a member with a field choice. Load alone (`--fixtures build-helper-members`).
 */
import { defineFixtures } from './_define'
import buildCreate from './build-create'

const sensor = (id: number, name: string, location: string, type = 'sensor') => ({
  id,
  stableId: `sensor.temp_${id}`,
  addonId: 'provider-homeassistant',
  type,
  name,
  location,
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

const SENSORS = [
  sensor(501, 'Living room sensor', 'Living room'),
  sensor(502, 'Kitchen sensor', 'Kitchen'),
  sensor(503, 'Bedroom sensor', 'Bedroom'),
  sensor(504, 'Bathroom sensor', 'Bathroom'),
  sensor(505, 'Hall sensor', 'Hall'),
  sensor(506, 'Garage sensor', 'Garage'),
  sensor(507, 'Cellar sensor', 'Cellar'),
  sensor(508, 'Study climate', 'Study', 'climate'),
]
const CLIMATE_ID = 508

export default defineFixtures({
  area: 'build-helper-members',
  description: 'Build page: the member picker of a temperature group',
  handlers: {
    ...buildCreate.handlers,
    'deviceManager.listAll': [
      ...(Array.isArray(buildCreate.handlers['deviceManager.listAll'])
        ? buildCreate.handlers['deviceManager.listAll']
        : []),
      ...SENSORS,
    ],
    'deviceManager.listDeviceIdsByCaps': (i: { capNames: readonly string[] }) =>
      i.capNames.includes('temperature-sensor')
        ? SENSORS.map((s) => s.id)
        : i.capNames.includes('climate-control')
          ? [CLIMATE_ID]
          : [],
    'deviceManager.getWireableFields': (i: { deviceId: number }) => ({
      caps:
        i.deviceId === CLIMATE_ID
          ? [
              { cap: 'temperature-sensor', fields: [{ path: 'temperature', kind: 'number' }] },
              { cap: 'climate-control', fields: [{ path: 'currentTemp', kind: 'number' }] },
            ]
          : [{ cap: 'temperature-sensor', fields: [{ path: 'temperature', kind: 'number' }] }],
    }),
    'deviceState.getSnapshot': (i: { deviceId: number }) => ({
      'temperature-sensor': { temperature: 18 + (i.deviceId % 7) },
      ...(i.deviceId === CLIMATE_ID ? { 'climate-control': { currentTemp: 21 } } : {}),
    }),
  },
})
