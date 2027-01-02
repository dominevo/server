/**
 * Customize tab of a device started by two-state readings and by areas of a camera
 * (planning#1714, planning#1710). `/devices/910?tab=customize` is the heater of
 * `customize-triggers` with a door contact, a plug, a motion sensor, a camera limited to two of
 * its areas, one whose only area was deleted, and one that has no areas at all (it can be picked
 * in `?dlg=trigger:add`). Load alone (`--fixtures customize-link-origins`).
 */
import { linkedTriggerFixtureSource as source } from './_link-sources'
import triggersArea from './customize-triggers'
import { defineFixtures } from './_define'

const base = triggersArea.handlers
const TARGET = 910
const DOOR = 430
const PLUG = 431
const LEAK = 432
const DRIVEWAY = 433
const YARD = 434
const PORCH = 435

const ADDED = [
  source(DOOR, 'sensor', 'Front door contact', 'Entrance'),
  source(PLUG, 'switch', 'Workshop plug', 'Workshop'),
  source(LEAK, 'sensor', 'Laundry leak sensor', 'Laundry'),
  source(DRIVEWAY, 'camera', 'Driveway camera', 'Driveway'),
  source(YARD, 'camera', 'Yard camera', 'Garden'),
  source(PORCH, 'camera', 'Porch camera', 'Entrance'),
]

const CAPS: Readonly<Record<number, readonly string[]>> = {
  [DOOR]: ['contact', 'tamper'],
  [PLUG]: ['switch'],
  [LEAK]: ['flood'],
}

const zone = (id: string, name: string) => ({
  id,
  name,
  kind: 'polygon',
  color: '#3b82f6',
  polygon: [
    { x: 0.1, y: 0.1 },
    { x: 0.6, y: 0.1 },
    { x: 0.6, y: 0.6 },
  ],
})
const ZONES: Readonly<Record<number, readonly unknown[]>> = {
  [DRIVEWAY]: [zone('z-gate', 'Gate'), zone('z-parking', 'Parking space'), zone('z-road', 'Road')],
  [YARD]: [zone('z-lawn', 'Lawn')],
}

const link = (blockId: string, name: string, values: object) => ({
  blockId,
  name,
  enabled: true,
  updatedAt: 1,
  templateId: 'builtin:linked-trigger',
  values: { target: TARGET, action: { actionId: 'switch.on' }, ...values },
})
const becomes = (deviceId: number, cap: string, fieldPath: string, value: boolean) => ({
  kind: 'device-becomes',
  deviceId,
  cap,
  fieldPath,
  becomes: value,
})

const INSTANCES = [
  link('blk-door', 'Front door contact → Stove', {
    when: [becomes(DOOR, 'contact', 'entryOpen', true)],
    onFor: 300,
  }),
  link('blk-plug', 'Workshop plug → Stove', {
    action: { actionId: 'switch.off' },
    when: [becomes(PLUG, 'switch', 'on', false)],
  }),
  link('blk-hall', 'Hall motion sensor → Stove', {
    when: [becomes(422, 'motion', 'detected', true)],
    onFor: 5,
    onForSourceEnds: true,
  }),
  link('blk-area', 'Driveway camera → Stove', {
    when: [
      {
        kind: 'detection',
        deviceIds: [DRIVEWAY],
        subjects: [{ macro: 'person' }, { macro: 'vehicle' }],
        zones: ['z-gate', 'z-parking'],
      },
    ],
    onFor: 120,
    onForAreaEmpty: true,
  }),
  link('blk-gone', 'Yard camera → Stove', {
    when: [
      {
        kind: 'detection',
        deviceIds: [YARD],
        subjects: [{ macro: 'person' }],
        zones: ['z-deleted'],
      },
    ],
    onFor: 300,
  }),
]

const get = (name: string): ((i: unknown) => unknown) => {
  const h = base[name]
  return typeof h === 'function' ? (i: unknown) => Reflect.apply(h, undefined, [i]) : () => h
}
const idsOf = (answer: unknown): readonly number[] =>
  Array.isArray(answer) ? answer.filter((id): id is number => typeof id === 'number') : []

const entry = (capName: string) => ({
  capName,
  kind: 'native',
  providerAddonId: 'provider-homematic',
  providerNodeId: 'hub',
  nativeAddonId: 'provider-homematic',
})
const bindingsOf = (deviceId: number): unknown =>
  CAPS[deviceId] === undefined
    ? get('deviceManager.getBindings')({ deviceId })
    : { deviceId, entries: CAPS[deviceId].map(entry) }

const listed = base['deviceManager.listAll']
const devices: readonly unknown[] = Array.isArray(listed) ? listed : []

export default defineFixtures({
  area: 'customize-link-origins',
  description: 'Customize tab of a device started by two-state readings and by areas of a camera',
  handlers: {
    ...base,
    'deviceManager.listAll': [...devices, ...ADDED],
    'deviceManager.getDevice': (i: { deviceId: number }) =>
      ADDED.find((d) => d.id === i.deviceId) ?? get('deviceManager.getDevice')(i),
    'deviceManager.listDeviceIdsByCaps': (i: { capNames?: readonly string[] }) => {
      const wanted = i.capNames ?? []
      const own = ADDED.filter((d) => CAPS[d.id]?.some((cap) => wanted.includes(cap)) === true)
      const others = wanted.flatMap((cap) =>
        idsOf(get('deviceManager.listDeviceIdsByCaps')({ capNames: [cap] })),
      )
      return [...new Set([...others, ...own.map((d) => d.id)])].toSorted((a, b) => a - b)
    },
    'deviceManager.getBindings': (i: { deviceId: number }) => bindingsOf(i.deviceId),
    'deviceManager.getBindingsBatch': (i: { deviceIds: readonly number[] }) =>
      i.deviceIds.map((deviceId) => {
        const answer = bindingsOf(deviceId)
        const entries =
          typeof answer === 'object' && answer !== null && 'entries' in answer ? answer.entries : []
        return { deviceId, entries }
      }),
    'zones.listZones': (i: { deviceId: number }) => ZONES[i.deviceId] ?? [],
    'coreBlocks.listTemplateInstances': (i: { deviceId?: number }) => ({
      instances: i.deviceId === undefined || i.deviceId === TARGET ? INSTANCES : [],
    }),
  },
})
