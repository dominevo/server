/**
 * A lock whose users are managed through the `lock-credentials` cap: `/devices/961`
 * holds three users (a PIN, a PIN + fingerprint, a disabled unnamed card).
 * `/devices/962` is a lock with no `lock-credentials` binding (no Access tab).
 * Load BEFORE `helpers`: `--fixtures lock-access,helpers`.
 */
import helpersArea from './helpers'
import { defineFixtures } from './_define'
import { H, NOW } from './_time'

const HA = 'provider-matter-broker'

const device = (id: number, name: string, stableId: string) => ({
  id,
  stableId,
  addonId: HA,
  type: 'lock',
  name,
  location: 'Front of house',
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

const LOCKS = [device(961, 'Front door', 'lock.front'), device(962, 'Back door', 'lock.back')]

const STATUS = {
  supported: true,
  maxUsers: 10,
  refreshedAt: NOW - 3 * H,
  users: [
    {
      userIndex: 1,
      name: 'Anna',
      enabled: true,
      credentials: [{ kind: 'pin', index: 1 }],
      readOnly: false,
    },
    {
      userIndex: 2,
      name: 'Marco',
      enabled: true,
      credentials: [
        { kind: 'pin', index: 2 },
        { kind: 'fingerprint', index: 1 },
      ],
      readOnly: false,
    },
    {
      userIndex: 3,
      name: null,
      enabled: false,
      credentials: [{ kind: 'rfid', index: 1 }],
      readOnly: true,
    },
  ],
}

const base = (path: string): ((i: unknown) => unknown) => {
  const h = helpersArea.handlers[path]
  return typeof h === 'function' ? (i: unknown) => (h as (x: unknown) => unknown)(i) : () => h
}

export default defineFixtures({
  area: 'lock-access',
  description: 'A lock with three users on the Access tab, and one without the cap',
  handlers: {
    // As on a real hub: a device-native cap is declared in the registry with NO provider.
    'capabilities.getCapability': (i: { name: string }) => ({
      name: i.name,
      mode: 'singleton',
      providers: [],
      activeProvider: null,
      disabledProviders: [],
    }),
    'deviceManager.listAll': (i: { addonId?: string }) => [
      ...(base('deviceManager.listAll')(i) as unknown[]),
      ...LOCKS,
    ],
    'deviceManager.getDevice': (i: { deviceId?: number }) =>
      LOCKS.find((d) => d.id === i.deviceId) ?? base('deviceManager.getDevice')(i),
    'deviceManager.getBindings': (i: { deviceId?: number }) => {
      if (!LOCKS.some((d) => d.id === i.deviceId)) return base('deviceManager.getBindings')(i)
      const caps = i.deviceId === 961 ? ['lock-control', 'lock-credentials'] : ['lock-control']
      return {
        deviceId: i.deviceId ?? 0,
        entries: caps.map((capName) => ({
          capName,
          providerAddonId: HA,
          providerNodeId: 'hub',
          nativeAddonId: HA,
        })),
      }
    },
    'deviceState.getSnapshot': (i: { deviceId?: number }) =>
      LOCKS.some((d) => d.id === i.deviceId)
        ? { 'lock-control': { state: 'locked', lastChangedAt: 1 } }
        : base('deviceState.getSnapshot')(i),
    'deviceState.getCapSlice': (i: { deviceId?: number; capName?: string }) =>
      LOCKS.some((d) => d.id === i.deviceId) && i.capName === 'lock-control'
        ? { state: 'locked', lastChangedAt: 1 }
        : base('deviceState.getCapSlice')(i),
    'powerSource.getStatus': { linked: false },
    'preferences.get': { rows: [] },
    'deviceHistory.listSeries': [],
    'deviceManager.getChildren': [],
    'deviceManager.listIdentityLinks': [],
    'notificationRules.listDeviceMutes': { mutedDeviceIds: [] },
    'lockCredentials.getStatus': STATUS,
    'mut:lockCredentials.refreshUsers': { ok: true, status: STATUS },
  },
})
