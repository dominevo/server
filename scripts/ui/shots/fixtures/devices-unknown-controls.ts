/**
 * Devices bound to their capabilities but with NO state slice pushed: the hero cards and
 * the table row controls draw the unknown state with their commands (planning#1465).
 * Invented data. `--fixtures devices-unknown-controls --route /devices` or
 * `--route /devices/<id>` (971 lock, 972 fan, 973 light, 974 humidifier, 975 cover,
 * 976 alarm, 977 script, 978 automation, 979 heater, 980 switch).
 */
import { defineFixtures } from './_define'

const device = (id: number, name: string, type: string, role: string | null = null) => ({
  id,
  stableId: `phone-${id}`,
  addonId: 'provider-homeassistant',
  type,
  name,
  location: 'Studio',
  disabled: false,
  parentDeviceId: null,
  role,
  online: true,
  probed: true,
  features: type === 'lock' ? ['lock-open'] : [],
  isCamera: false,
  config: {},
  secretConfigPaths: [],
  metadata: {},
})

const DEVICES = [
  device(971, 'Porta ingresso', 'lock'),
  device(972, 'Ventilatore soffitto', 'fan'),
  device(973, 'Faro giardino', 'light'),
  device(974, 'Umidificatore camera', 'humidifier'),
  device(975, 'Tapparella salone', 'cover'),
  device(976, 'Allarme casa', 'alarm-panel'),
  device(977, 'Buonanotte', 'script'),
  device(978, 'Luci al tramonto', 'automation'),
  device(979, 'Stufa veranda', 'switch', 'switch-heater'),
  device(980, 'Presa studio', 'switch'),
  device(981, 'Rubinetto orto', 'valve'),
  device(982, 'Lettore salotto', 'media-player'),
  device(983, 'Clima camera', 'climate'),
  device(984, 'Lavastoviglie', 'dishwasher'),
  device(985, 'Ciotola gatto', 'pet-feeder'),
]

const bind = (caps: readonly string[]) =>
  caps.map((capName) => ({
    capName,
    kind: 'native' as const,
    providerAddonId: 'provider-homeassistant',
    providerNodeId: 'hub',
    nativeAddonId: 'provider-homeassistant',
  }))

const CAPS: Record<number, readonly string[]> = {
  971: ['lock-control', 'device-status'],
  972: ['switch', 'fan-control', 'device-status'],
  973: ['switch', 'brightness', 'device-status'],
  974: ['humidifier', 'device-status'],
  975: ['cover', 'device-status'],
  976: ['alarm-panel', 'device-status'],
  977: ['script-runner', 'device-status'],
  978: ['automation-control', 'device-status'],
  979: ['switch', 'device-status'],
  980: ['switch', 'device-status'],
  981: ['valve', 'device-status'],
  982: ['media-player', 'device-status'],
  983: ['climate-control', 'device-status'],
  984: ['dishwasher', 'device-status'],
  985: ['pet-feeder', 'device-status'],
}

export default defineFixtures({
  area: 'devices-unknown-controls',
  description:
    'Bound devices with no pushed state: hero cards and row controls in the unknown state',
  handlers: {
    'integrations.list': [
      {
        id: 'int_ha',
        addonId: 'provider-homeassistant',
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
      entries: bind(CAPS[i.deviceId ?? 0] ?? ['device-status']),
    }),
    'deviceState.getSnapshot': () => ({}),
    'deviceState.getCapSlice': () => null,
    'heroLayout.getRowModels': (i: { deviceIds?: readonly number[] }) =>
      (i.deviceIds ?? []).map(() => null),
    'tags.list': [],
  },
})
