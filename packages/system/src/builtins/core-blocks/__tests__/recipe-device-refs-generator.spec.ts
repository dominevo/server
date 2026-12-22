import {
  type AutomationRecipeInput,
  type AutomationWhen,
  AutomationRecipeSchema,
  generateAutomationBlock,
  LEAF_DEVICE_ID_FIELD,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { codeNamesDevice } from '../recipe-device-refs.js'

/**
 * The reader of hand-written code is only as good as the shapes the generator writes: a recipe
 * whose code the fold can no longer parse is read by it. Every `when` leaf kind that takes a
 * device, and every action that targets one, is generated here and read back.
 */

const ID = 4_141

type DeviceLeafKind = {
  [K in keyof typeof LEAF_DEVICE_ID_FIELD]: (typeof LEAF_DEVICE_ID_FIELD)[K] extends null
    ? never
    : K
}[keyof typeof LEAF_DEVICE_ID_FIELD]

type When = AutomationWhen

const LEAVES: Readonly<Record<DeviceLeafKind, (id: number) => When>> = {
  'device-becomes': (id) => ({
    kind: 'device-becomes',
    deviceId: id,
    cap: 'motion',
    fieldPath: 'detected',
    becomes: true,
  }),
  'device-event': (id) => ({
    kind: 'device-event',
    category: 'device.state-changed',
    deviceId: id,
  }),
  'device-fired': (id) => ({ kind: 'device-fired', deviceId: id }),
  'device-fault-raised': (id) => ({ kind: 'device-fault-raised', deviceId: id, codes: [] }),
  detection: (id) => ({
    kind: 'detection',
    subjects: [{ macro: 'person' }],
    deviceIds: [id],
  }),
  stationary: (id) => ({
    kind: 'stationary',
    deviceIds: [id],
    phase: 'appeared',
  }),
  audio: (id) => ({ kind: 'audio', deviceId: id, loudDbfs: -20 }),
  'device-is': (id) => ({
    kind: 'device-is',
    deviceId: id,
    cap: 'switch',
    fieldPath: 'on',
    operator: 'eq',
    value: true,
  }),
  'device-fault-is': (id) => ({ kind: 'device-fault-is', deviceId: id, codes: [] }),
  'stationary-present': (id) => ({ kind: 'stationary-present', deviceId: id }),
}

const ANCHOR: When = {
  kind: 'device-becomes',
  deviceId: 9_001,
  cap: 'motion',
  fieldPath: 'detected',
  becomes: true,
}

const codeOf = (input: AutomationRecipeInput): string =>
  generateAutomationBlock({ name: 'generated', recipe: AutomationRecipeSchema.parse(input) })

const COMMAND = {
  kind: 'command' as const,
  target: { kind: 'devices' as const, ids: [9_002] },
  actionId: 'cover.open',
  args: {},
}

describe('codeNamesDevice reads what the REAL generator writes', () => {
  it('has a case for every leaf kind that takes a device', () => {
    const withDevice = Object.entries(LEAF_DEVICE_ID_FIELD)
      .filter(([, field]) => field !== null)
      .map(([kind]) => kind)
      .sort()
    expect(Object.keys(LEAVES).sort()).toEqual(withDevice)
  })

  for (const [kind, leaf] of Object.entries(LEAVES)) {
    it(`a ${kind} leaf names its device, as a trigger and as a condition`, () => {
      const asTrigger = codeOf({ when: leaf(ID), actions: [COMMAND] })
      expect(codeNamesDevice(asTrigger, ID).kind).toBe('names')
      expect(codeNamesDevice(asTrigger, 5_555).kind).toBe('no')
      const asCondition = codeOf({
        when: { kind: 'any', children: [ANCHOR, leaf(ID)] },
        actions: [COMMAND],
      })
      expect(codeNamesDevice(asCondition, ID).kind).toBe('names')
    })
  }

  it('a command target and a step condition name their devices', () => {
    const code = codeOf({
      when: ANCHOR,
      actions: [
        {
          kind: 'command',
          target: { kind: 'devices', ids: [ID, 9_002] },
          actionId: 'cover.open',
          args: {},
        },
        { kind: 'wait', seconds: 1, if: LEAVES['device-is'](ID + 1) },
      ],
    })
    expect(codeNamesDevice(code, ID).kind).toBe('names')
    expect(codeNamesDevice(code, ID + 1).kind).toBe('names')
  })

  it('a lock trigger with a principal and a held trigger name the lock', () => {
    const lock = codeOf({
      when: {
        kind: 'device-becomes',
        deviceId: ID,
        cap: 'lock-control',
        fieldPath: 'state',
        becomes: 'unlocked',
        principal: { users: [{ name: 'someone' }] },
      },
      actions: [COMMAND],
    })
    expect(codeNamesDevice(lock, ID).kind).toBe('names')
    const held = codeOf({
      when: {
        kind: 'device-becomes',
        deviceId: ID,
        cap: 'motion',
        fieldPath: 'detected',
        becomes: true,
        for: { ms: 5_000, mode: 'held' },
      },
      actions: [COMMAND],
    })
    expect(codeNamesDevice(held, ID).kind).toBe('names')
  })

  it('a notification button names its device', () => {
    const code = codeOf({
      when: ANCHOR,
      actions: [
        {
          kind: 'notify',
          targetId: 'target',
          body: 'hello',
          buttons: [{ label: 'Restart', deviceId: ID, actionId: 'workload.restart' }],
        },
      ],
    })
    expect(codeNamesDevice(code, ID).kind).toBe('names')
  })
})
