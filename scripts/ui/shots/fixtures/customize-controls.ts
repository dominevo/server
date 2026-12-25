/**
 * Customize tab of a device that commands others with its own events
 * ("Controls"). `/devices/421?tab=customize` is a six-key remote with two links
 * of its own and one it shares with a wall button; `/devices/424?tab=customize`
 * is a wall dimmer that is commanded by one device and commands another, so it
 * shows both sides. Load alone (`--fixtures customize-controls`).
 */
import triggersArea from './customize-triggers'
import { defineFixtures } from './_define'

const base = triggersArea.handlers
const REMOTE = 421
const DIMMER_ID = 424

const get = (name: string): ((i: unknown) => unknown) => {
  const h = base[name]
  return typeof h === 'function' ? (i: unknown) => Reflect.apply(h, undefined, [i]) : () => h
}

const DIMMER = {
  id: DIMMER_ID,
  stableId: 'light-424',
  addonId: 'provider-homematic',
  type: 'light',
  name: 'Wall dimmer',
  location: 'Living room',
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

const pressed = (deviceId: number, key: string, event: string) => ({
  kind: 'device-fired',
  deviceId,
  sourceIds: [key],
  eventIds: [event],
})

const link = (blockId: string, updatedAt: number, enabled: boolean, values: object) => ({
  blockId,
  name: blockId,
  enabled,
  updatedAt,
  templateId: 'builtin:linked-trigger',
  values,
})

const INSTANCES = [
  link('blk-stove', 11, true, {
    target: 910,
    action: { actionId: 'switch.toggle' },
    when: [pressed(REMOTE, '1', 'PRESS_SHORT')],
  }),
  link('blk-dimmer', 12, true, {
    target: DIMMER_ID,
    action: { actionId: 'switch.on' },
    when: [pressed(REMOTE, '2', 'PRESS_SHORT'), { kind: 'device-fired', deviceId: 420 }],
    onFor: 300,
  }),
  link('blk-dimmer-stove', 13, false, {
    target: 910,
    action: { actionId: 'switch.off' },
    when: [{ kind: 'device-fired', deviceId: DIMMER_ID, eventIds: ['PRESS_LONG'] }],
  }),
]

const entry = (capName: string) => ({
  capName,
  kind: 'native',
  providerAddonId: 'provider-homematic',
  providerNodeId: 'hub',
  nativeAddonId: 'provider-homematic',
})
const OWN_CAPS: Readonly<Record<number, readonly string[]>> = {
  [REMOTE]: ['event-emitter'],
  [DIMMER_ID]: ['switch', 'brightness', 'event-emitter'],
}

function bindingsOf(i: { deviceId: number }): unknown {
  const own = OWN_CAPS[i.deviceId]
  return own === undefined
    ? get('deviceManager.getBindings')(i)
    : { deviceId: i.deviceId, entries: own.map(entry) }
}

const COMMANDABLE = [910, 911, 410, DIMMER_ID]
const listed = base['deviceManager.listAll']
const devices: readonly unknown[] = Array.isArray(listed) ? listed : []

export default defineFixtures({
  area: 'customize-controls',
  description: 'Customize tab of a device whose events command others ("Controls")',
  handlers: {
    ...base,
    'deviceManager.listAll': [...devices, DIMMER],
    'deviceManager.getDevice': (i: { deviceId: number }) =>
      i.deviceId === DIMMER_ID ? DIMMER : get('deviceManager.getDevice')(i),
    'deviceManager.getBindings': bindingsOf,
    'deviceManager.getBindingsBatch': (i: { deviceIds: readonly number[] }) =>
      i.deviceIds.map((deviceId) => {
        const answer: unknown = bindingsOf({ deviceId })
        const entries =
          typeof answer === 'object' && answer !== null && 'entries' in answer ? answer.entries : []
        return { deviceId, entries }
      }),
    'deviceManager.listDeviceIdsByCaps': (i: { capNames: readonly string[] }) => {
      if (i.capNames.includes('switch')) return COMMANDABLE
      if (i.capNames[0] === 'event-emitter') return [420, REMOTE, 423, DIMMER_ID]
      return i.capNames.length > 1 ? [] : get('deviceManager.listDeviceIdsByCaps')(i)
    },
    'deviceState.getCapSlice': (i: { deviceId: number; capName: string }) =>
      i.capName === 'event-emitter' && i.deviceId === DIMMER_ID
        ? get('deviceState.getCapSlice')({ ...i, deviceId: 420 })
        : get('deviceState.getCapSlice')(i),
    'auth.listLoginMethods': [],
    'coreBlocks.listTemplateInstances': (i: { deviceId?: number }) => ({
      instances: INSTANCES.filter(
        (x) => i.deviceId === undefined || Reflect.get(x.values, 'target') === i.deviceId,
      ),
    }),
  },
})
