/**
 * Input helpers (planning#982): the value is the composer's, kept in a store
 * that outlives the device. A second device instance on the same store reads
 * back what the first wrote — the marked value, never a default.
 */
import {
  type DeviceContext,
  type IDeviceRuntimeState,
  compileHelper,
  controlCapability,
  DeviceType,
  type InputHelperSpec,
  type InputValue,
  switchCapability,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { withDefaultSwitchToggle } from '../../../kernel/moleculer/switch-toggle.js'
import { planNew } from '../composer-plan.js'
import { inputDeviceClass, type InputValuePort, InputComposedDevice } from '../input-device.js'
import { LOOKUP_CAP } from './fixtures.js'

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child() {
    return this
  },
  withTags() {
    return this
  },
}

/** A store that outlives every device built on it, like the settings store behind the composer. */
class MemoryStore implements InputValuePort {
  readonly rows = new Map<number, InputValue>()
  failWrites = false
  async read(deviceId: number): Promise<unknown> {
    return this.rows.get(deviceId)
  }
  async write(deviceId: number, value: InputValue): Promise<void> {
    if (this.failWrites) throw new Error('disk full')
    this.rows.set(deviceId, value)
  }
}

interface Providers {
  readonly [cap: string]: Readonly<Record<string, (input: unknown) => Promise<void>>>
}

function build(spec: InputHelperSpec, store: InputValuePort, id = 9) {
  let runtime: IDeviceRuntimeState | null = null
  const providers: Record<string, Record<string, (input: unknown) => Promise<void>>> = {}
  // The kernel's DeviceContext is far wider than the composer reads: the one documented spec boundary.
  const ctx = {
    id,
    stableId: `composed:${id}`,
    parentDeviceId: null,
    deviceMeta: {
      id,
      stableId: `composed:${id}`,
      addonId: 'composer',
      type: DeviceType.Switch,
      name: 'Helper',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: {},
    initialRuntimeState: {},
    eventBus: {
      emit: () => {},
      subscribe: () => () => {},
      getRecent: () => [],
    },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }, provider: object) => {
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
      const wrapped =
        cap.name === switchCapability.name
          ? withDefaultSwitchToggle(cap.name, provider, {
              deviceId: id,
              readSlice: () => runtime?.getCapState('switch'),
              logger,
            })
          : provider
      providers[cap.name] = Object.fromEntries(
        Object.entries(wrapped).flatMap(([name, fn]) =>
          typeof fn === 'function' ? [[name, (input: unknown) => fn.call(wrapped, input)]] : [],
        ),
      )
    },
    unregisterNativeCap: () => {},
    logger,
    api: {},
  } as unknown as DeviceContext
  const device = new InputComposedDevice(ctx, spec, store)
  const slice = (cap: string): unknown => runtime?.getCapState(cap)
  const call = (cap: string, method: string, input: unknown): Promise<void> => {
    const fn = (providers as Providers)[cap]?.[method]
    if (fn === undefined) throw new Error(`${cap}.${method} is not served`)
    return fn(input)
  }
  return { device, slice, call }
}

const TOGGLE: InputHelperSpec = {
  kind: 'input',
  variant: 'toggle',
  initial: false,
}
const SELECT: InputHelperSpec = {
  kind: 'input',
  variant: 'select',
  options: ['fan', 'stove'],
  initial: 'fan',
}

describe('an input helper keeps its value', () => {
  it('a value written by one device is read back by a NEW instance on the same store', async () => {
    const store = new MemoryStore()
    const first = build(TOGGLE, store)
    await first.device.seedHeld()
    expect(first.slice('switch')).toMatchObject({ on: false })
    await first.call('switch', 'setState', { deviceId: 9, on: true })
    expect(store.rows.get(9)).toBe(true)

    const second = build(TOGGLE, store)
    await second.device.seedHeld()
    // `initial` is false: only the store can have said true.
    expect(second.slice('switch')).toMatchObject({ on: true })
  })

  it('seeds `initial` when the store holds nothing, and does not persist it', async () => {
    const store = new MemoryStore()
    const select = build(SELECT, store)
    await select.device.seedHeld()
    expect(select.slice('control')).toMatchObject({
      kind: 'select',
      value: 'fan',
    })
    expect(store.rows.size).toBe(0)
  })

  it('drops a stored value the spec no longer allows', async () => {
    const store = new MemoryStore()
    store.rows.set(9, 'oven')
    const select = build(SELECT, store)
    await select.device.seedHeld()
    expect(select.slice('control')).toMatchObject({ value: 'fan' })
  })

  it('a failed store write refuses by name and leaves the slice unchanged', async () => {
    const store = new MemoryStore()
    const toggle = build(TOGGLE, store)
    await toggle.device.seedHeld()
    store.failWrites = true
    await expect(toggle.call('switch', 'setState', { deviceId: 9, on: true })).rejects.toThrow(
      /store-failed/,
    )
    expect(toggle.slice('switch')).toMatchObject({ on: false })
  })

  it('is online once seeded, and stays unknown while its store cannot be read', async () => {
    const store = new MemoryStore()
    let broken = true
    const flaky: InputValuePort = {
      read: async (id) => {
        if (broken) throw new Error('locked')
        return store.read(id)
      },
      write: (id, value) => store.write(id, value),
    }
    const select = build(SELECT, flaky)
    await select.device.seedHeld()
    expect(select.slice('device-status')).toMatchObject({ online: false, unknown: true })
    broken = false
    await select.device.seedHeld()
    expect(select.slice('device-status')).toMatchObject({ online: true })
    expect(select.slice('device-status')).not.toHaveProperty('unknown', true)
  })

  it('an unreadable store leaves the slice as it is and retries on the next seed', async () => {
    const store = new MemoryStore()
    store.rows.set(9, 'stove')
    let broken = true
    const flaky: InputValuePort = {
      read: async (id) => {
        if (broken) throw new Error('locked')
        return store.read(id)
      },
      write: (id, value) => store.write(id, value),
    }
    const select = build(SELECT, flaky)
    await select.device.seedHeld()
    expect(select.slice('control')).toBeUndefined()
    broken = false
    await select.device.seedHeld()
    expect(select.slice('control')).toMatchObject({ value: 'stove' })
  })

  it('switch.toggle writes the store through setState', async () => {
    const store = new MemoryStore()
    const toggle = build(TOGGLE, store)
    await toggle.device.seedHeld()
    await toggle.call('switch', 'toggle', { deviceId: 9 })
    expect(store.rows.get(9)).toBe(true)
  })
})

describe('a write is refused by name and changes nothing', () => {
  const cases: ReadonlyArray<readonly [string, InputHelperSpec, unknown, RegExp]> = [
    [
      'out of range',
      { kind: 'input', variant: 'number', min: 0, max: 10, step: 1 },
      { kind: 'numeric', value: 11 },
      /out-of-range/,
    ],
    ['not an option', SELECT, { kind: 'select', value: 'oven' }, /not-an-option/],
    [
      'too long',
      { kind: 'input', variant: 'text', maxLength: 3 },
      { kind: 'text', value: 'abcd' },
      /too-long/,
    ],
    [
      'malformed date',
      { kind: 'input', variant: 'datetime', mode: 'date' },
      { kind: 'datetime', value: '2026-13-01' },
      /malformed-datetime/,
    ],
    ['wrong kind', SELECT, { kind: 'text', value: 'fan' }, /wrong-kind/],
  ]
  it.each(cases)('%s', async (_name, spec, control, message) => {
    const store = new MemoryStore()
    const device = build(spec, store)
    await device.device.seedHeld()
    const before = JSON.stringify(device.slice('control'))
    await expect(device.call('control', 'setValue', { deviceId: 9, control })).rejects.toThrow(
      message,
    )
    expect(store.rows.size).toBe(0)
    expect(JSON.stringify(device.slice('control'))).toBe(before)
  })

  it('serves a valid select write and steps through the options', async () => {
    const store = new MemoryStore()
    const select = build(SELECT, store)
    await select.device.seedHeld()
    await select.call('control', 'next', { deviceId: 9, cycle: false })
    expect(store.rows.get(9)).toBe('stove')
    await expect(select.call('control', 'next', { deviceId: 9, cycle: false })).rejects.toThrow()
    await select.call('control', 'next', { deviceId: 9, cycle: true })
    expect(store.rows.get(9)).toBe('fan')
  })

  it('serves no step on a text input', () => {
    const text = build({ kind: 'input', variant: 'text' }, new MemoryStore())
    expect(() => text.call('control', 'next', { deviceId: 9, cycle: true })).toThrow(/not served/)
    expect(controlCapability.name).toBe('control')
  })
})

describe('planning an input helper block', () => {
  function block(spec: InputHelperSpec, updatedAt: number) {
    const compiled = compileHelper(spec)
    if (!compiled.ok) throw new Error('refused')
    return {
      id: 'b1',
      name: 'Estate',
      composition: compiled.composition,
      enabled: true,
      updatedAt,
    }
  }
  const target = { kind: 'new', type: DeviceType.Switch } as const

  it('plans no field, no problem, and a shape that moves with the spec', () => {
    const store = new MemoryStore()
    const a = planNew(block(TOGGLE, 1), target, LOOKUP_CAP, new Set(), store)
    const b = planNew(block({ ...TOGGLE, initial: true }, 2), target, LOOKUP_CAP, new Set(), store)
    expect(a.problems).toEqual([])
    expect(a.fields).toEqual([])
    expect(a.declaration).not.toBeNull()
    expect(a.shape).not.toEqual(b.shape)
    expect(typeof inputDeviceClass).toBe('function')
  })
})
