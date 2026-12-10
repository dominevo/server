/**
 * Customize tab of a device other devices trigger. `/devices/910?tab=customize` is the
 * built heater of `customize-heater` with linked triggers: a wall button on any
 * event, one automation holding two events of the SAME remote (one row, two
 * events), a motion sensor holding it on for five minutes, and a camera holding it
 * on at night on a person or a vehicle. `/automations?tab=custom-device` shows the trigger count on its row. Load alone
 * (`--fixtures customize-triggers`).
 */
import heaterArea from './customize-heater'
import { defineFixtures } from './_define'

const HM = 'provider-homematic'
const base = heaterArea.handlers

function source(id: number, type: string, name: string, location: string) {
  return {
    id,
    stableId: `${type}-${id}`,
    addonId: HM,
    type,
    name,
    location,
    disabled: false,
    parentDeviceId: null,
    role: null,
    online: true,
    probed: true,
    features: [],
    isCamera: type === 'camera',
    config: {},
    secretConfigPaths: [],
    metadata: {},
  }
}

const WALL = source(420, 'button', 'Wall button', 'Living room')
const REMOTE = source(421, 'button', 'Six-key remote', 'Living room')
const MOTION = source(422, 'sensor', 'Hall motion sensor', 'Hall')
const CAMERA = source(423, 'camera', 'Garden camera', 'Garden')
const ADDED = [WALL, REMOTE, MOTION, CAMERA]

const INSTANCES = [
  {
    blockId: 'blk-trigger-wall',
    name: 'Wall button → Stove',
    enabled: true,
    templateId: 'builtin:linked-trigger',
    values: {
      target: 910,
      action: { actionId: 'switch.toggle' },
      when: [{ kind: 'device-fired', deviceId: 420 }],
    },
  },
  {
    blockId: 'blk-trigger-remote',
    name: 'Six-key remote → Stove',
    enabled: false,
    templateId: 'builtin:linked-trigger',
    values: {
      target: 910,
      action: { actionId: 'switch.off' },
      when: [
        {
          kind: 'device-fired',
          deviceId: 421,
          sourceIds: ['3'],
          eventIds: ['PRESS_SHORT'],
        },
        {
          kind: 'device-fired',
          deviceId: 421,
          sourceIds: ['3'],
          eventIds: ['PRESS_LONG'],
        },
      ],
    },
  },
  {
    blockId: 'blk-trigger-motion',
    name: 'Hall motion sensor → Stove',
    enabled: true,
    templateId: 'builtin:linked-trigger',
    values: {
      target: 910,
      action: { actionId: 'switch.on' },
      when: [
        {
          kind: 'device-becomes',
          deviceId: 422,
          cap: 'motion',
          fieldPath: 'detected',
          becomes: true,
        },
      ],
      onFor: 300,
    },
  },
  {
    blockId: 'blk-trigger-camera',
    name: 'Garden camera → Stove',
    enabled: true,
    templateId: 'builtin:linked-trigger',
    values: {
      target: 910,
      action: { actionId: 'switch.on' },
      when: [
        {
          kind: 'detection',
          deviceIds: [423],
          subjects: [{ macro: 'person' }, { macro: 'vehicle' }],
        },
      ],
      onFor: 5430,
      condition: {
        kind: 'any',
        children: [
          {
            kind: 'time-is',
            between: {
              from: { kind: 'clock', hh: 22, mm: 0 },
              to: { kind: 'clock', hh: 6, mm: 30 },
            },
          },
          {
            kind: 'all',
            children: [
              {
                kind: 'device-is',
                deviceId: 422,
                cap: 'binary',
                fieldPath: 'on',
                operator: 'eq',
                value: false,
              },
              { kind: 'not', child: { kind: 'time-is', days: ['sat', 'sun'] } },
            ],
          },
        ],
      },
    },
  },
]

const NOW = Date.now()
const MIN = 60_000

function run(
  id: string,
  deviceId: number,
  ago: number,
  eventType: string,
  sourceId: string,
  failure?: string,
) {
  const at = NOW - ago * MIN
  return {
    runId: id,
    startedAt: at,
    endedAt: at + 400,
    lastAt: at + 400,
    outcome: failure === undefined ? 'ran' : 'failed',
    repeat: 1,
    conditions: [],
    trigger: {
      kind: 'device-fired',
      outcome: 'pass',
      reason: `${eventType} from ${sourceId}`,
      vars: { deviceId, eventType, sourceId },
    },
    steps:
      failure === undefined
        ? [{ path: 'actions.0', kind: 'cap', outcome: 'ok', message: '' }]
        : [
            {
              path: 'actions.0',
              kind: 'cap',
              outcome: 'error',
              message: failure,
            },
          ],
  }
}

const TRACES: Readonly<Record<string, readonly unknown[]>> = {
  'blk-trigger-wall': [
    run('w1', 420, 190, 'PRESS_SHORT', 'channel 2'),
    run('w2', 420, 95, 'PRESS_SHORT', 'channel 2', 'Heater is not reachable'),
    run('w3', 420, 12, 'PRESS_LONG', 'channel 2'),
  ],
  'blk-trigger-remote': [run('r1', 421, 40, 'PRESS_SHORT', '3')],
}

const get = (name: string): ((i: unknown) => unknown) => {
  const h = base[name]
  return typeof h === 'function' ? (i: unknown) => Reflect.apply(h, undefined, [i]) : () => h
}

/** A rotary wall control: many events, no parts. */
const KNOB_EVENTS: readonly (readonly [string, string])[] = [
  ['PRESS_SHORT', 'Short press'],
  ['PRESS_LONG', 'Long press'],
  ['PRESS_DOUBLE', 'Double press'],
  ['PRESS_RELEASE', 'Released after hold'],
  ['ROTATE_LEFT', 'Rotated left'],
  ['ROTATE_RIGHT', 'Rotated right'],
  ['ROTATE_LEFT_PRESSED', 'Rotated left while pressed'],
  ['ROTATE_RIGHT_PRESSED', 'Rotated right while pressed'],
]
const REMOTE_KEYS = ['1', '2', '3', '4', '5', '6']

/** What each event source declares it fires, so the dialog offers its events and parts. */
function emitterSlice(deviceId: number): unknown {
  const vocabulary =
    deviceId === 420
      ? KNOB_EVENTS.map(([id, label]) => ({ id, label }))
      : REMOTE_KEYS.flatMap((key) =>
          KNOB_EVENTS.slice(0, 4).map(([id, label]) => ({
            id,
            label,
            source: { id: key, label: `Key ${key}` },
          })),
        )
  return {
    eventTypes: [...new Set(vocabulary.map((v) => v.id))],
    vocabulary,
    lastEvent: null,
    eventCountSinceStart: 0,
  }
}

/** The target is also dimmable and oscillates, so its action picker lists more than on / off / toggle. */
function bindingsOf(i: { deviceId?: number }): unknown {
  const answer = get('deviceManager.getBindings')(i)
  if (i.deviceId !== 910 || typeof answer !== 'object' || answer === null) return answer
  const entries = 'entries' in answer && Array.isArray(answer.entries) ? answer.entries : []
  const entry = (capName: string) => ({
    capName,
    kind: 'native',
    providerAddonId: 'composer',
    providerNodeId: 'hub',
    nativeAddonId: 'composer',
  })
  return {
    ...answer,
    entries: [...entries, entry('brightness'), entry('fan-control')],
  }
}

const listed = base['deviceManager.listAll']
const devices: readonly unknown[] = Array.isArray(listed) ? listed : []

export default defineFixtures({
  area: 'customize-triggers',
  description: 'Customize tab of a device with linked triggers ("Triggered by")',
  handlers: {
    ...base,
    'deviceManager.listAll': [...devices, ...ADDED],
    'deviceManager.getDevice': (i: { deviceId: number }) =>
      ADDED.find((d) => d.id === i.deviceId) ?? get('deviceManager.getDevice')(i),
    'deviceManager.listDeviceIdsByCaps': (i: { capNames?: readonly string[] }) => {
      const cap = i.capNames?.[0] ?? ''
      if (cap === 'switch') return [910, 911, 410]
      // the garden camera is a doorbell: it detects AND fires a button event
      if (cap === 'event-emitter') return [420, 421, 423]
      if (cap === 'motion') return [422, 423]
      return get('deviceManager.listDeviceIdsByCaps')(i)
    },
    // The action picker of a row asks which caps the commanded device binds (one batch read).
    'deviceManager.getBindings': bindingsOf,
    'deviceManager.getBindingsBatch': (i: { deviceIds: readonly number[] }) =>
      i.deviceIds.map((deviceId) => {
        const answer: unknown = bindingsOf({ deviceId })
        const entries =
          typeof answer === 'object' && answer !== null && 'entries' in answer ? answer.entries : []
        return { deviceId, entries }
      }),
    'deviceState.getCapSlice': (i: { deviceId: number; capName: string }) =>
      i.capName === 'event-emitter' && (i.deviceId === 420 || i.deviceId === 421)
        ? emitterSlice(i.deviceId)
        : get('deviceState.getCapSlice')(i),
    'tags.list': [],
    'heroLayout.getHeroModel': null,
    'coreBlocks.list': { blocks: [] },
    'coreBlocks.getTraces': (i: { blockId?: string }) => ({
      traces: TRACES[i.blockId ?? ''] ?? [],
      lastError: null,
    }),
    'deviceManager.listAreas': [],
    'deviceManager.listBindableCapsForDeviceType': [],
    'userManagement.listUsers': [],
    'deviceHistory.listSeries': [],
    'deviceManager.getLinkedDevicesBatch': (i: { deviceIds: readonly number[] }) =>
      i.deviceIds.map((deviceId) => ({
        deviceId,
        mode: 'manual',
        devices: [],
      })),
    // The camera in the fleet makes the page ask for its link slots.
    'deviceExtension.listSlots': [],
    'coreBlocks.listTemplateInstances': (i: { deviceId?: number }) => ({
      instances: i.deviceId === undefined || i.deviceId === 910 ? INSTANCES : [],
    }),
  },
})
