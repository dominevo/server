/**
 * The fold a device declares at register honours the operator's choice of form
 * (planning#1459): the provider lists its forms and its own rule, the core keeps
 * the pick, and the declaration sent is the pick's. A pick the provider no longer
 * lists folds nothing, warns once, and never becomes another key.
 */
import {
  CONTAINER_FORM_KEY,
  DeviceType,
  type AccessoryChildSpec,
  type AddonApi,
  type ContainerFoldDeclaration,
  type DeviceForm,
  type IDevice,
  type IEventBus,
  type IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '../../capability-registry.js'
import { DeviceRegistry } from '../../device-registry.js'
import { createBrokerDeviceManagerApi } from '../../moleculer/device-cap-proxy.js'

const PARENT_ID = 7300
const PARENT_STABLE = 'board-1'
const COVER: DeviceForm = { key: 'cover-1', type: DeviceType.Cover, label: 'Shutter' }
const SWITCH: DeviceForm = { key: 'switch-1', type: DeviceType.Switch, label: 'Relay' }
/** What the provider's own rule picks: the cover. */
const AUTOMATIC: ContainerFoldDeclaration = { type: DeviceType.Cover, primaryChildKey: 'cover-1' }

let nextId = 9300

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

const bus: IEventBus = { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] }

function child(ctx: { id: number; stableId: string }): IDevice {
  const device = {
    id: ctx.id,
    stableId: ctx.stableId,
    parentDeviceId: null,
    type: 'sensor',
    name: ctx.stableId,
    online: true,
    features: [],
    config: { values: {}, get: () => undefined, set: async () => {}, setAll: async () => {} },
    removeDevice: async () => {},
    getSettingsUISchema: () => ({ sections: [] }),
    applySettingsPatch: async () => {},
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- test double
  return device as unknown as IDevice
}

function spec(suffix: string): AccessoryChildSpec {
  return {
    stableIdSuffix: suffix,
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- enum value in a test double
    meta: { type: 'sensor' as DeviceType, name: suffix },
    config: {},
    factory: (ctx) => child(ctx),
  }
}

interface Setup {
  /** The provider's forms; empty = a provider that lists none. */
  readonly forms: readonly DeviceForm[]
  /** What the provider's own rule declares. */
  readonly rule: ContainerFoldDeclaration | null
  /** What `loadMeta` answers for the parent. */
  readonly loadMeta: () => unknown
}

interface Calls {
  readonly registers: Record<string, unknown>[]
  readonly logger: IScopedLogger
}

async function run(setup: Setup): Promise<Calls> {
  const calls: Calls = { registers: [], logger: makeLogger() }
  const api = {
    deviceManager: new Proxy({} as Record<string, unknown>, {
      get(_t, method) {
        if (typeof method !== 'string') return undefined
        const handler = vi.fn(async (input: unknown) => {
          if (method === 'allocateDeviceId') return { id: nextId++ }
          if (method === 'registerDevice' && typeof input === 'object' && input !== null) {
            // The spawned accessory children register through the same call; only the parent's matters.
            if (Reflect.get(input, 'id') === PARENT_ID) calls.registers.push({ ...input })
          }
          if (method === 'loadMeta') {
            return Reflect.get(Object(input), 'deviceId') === PARENT_ID ? setup.loadMeta() : null
          }
          if (method === 'loadRuntimeState' || method === 'loadConfig') return {}
          if (method === 'getChildren') return []
          return undefined
        })
        return { mutate: handler, query: handler }
      },
    }),
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- test double
  } as unknown as AddonApi
  const deviceApi = createBrokerDeviceManagerApi({
    api,
    addonId: 'provider-esphome',
    nodeId: 'hub',
    logger: calls.logger,
    eventBus: bus,
    registry: new DeviceRegistry(),
    capabilityRegistry: new CapabilityRegistry(makeLogger()),
  })
  const parent = {
    id: PARENT_ID,
    stableId: PARENT_STABLE,
    parentDeviceId: null,
    type: 'container',
    name: 'Board',
    online: true,
    features: [],
    config: { values: {}, get: () => undefined, set: async () => {}, setAll: async () => {} },
    runtimeState: {
      getCapState: (cap: string) => (cap === 'feature-probe' ? { lastProbedAt: 1 } : undefined),
      subscribeCap: () => () => {},
    },
    removeDevice: async () => {},
    getSettingsUISchema: () => ({ sections: [] }),
    applySettingsPatch: async () => {},
    onProbe: async () => {},
    getAccessoryChildren: () => [spec('cover-1'), spec('switch-1')],
    getContainerFold: () => setup.rule,
    getContainerForms: () => setup.forms,
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- test double
  await deviceApi.register(parent as unknown as IDevice)
  return calls
}

const withChoice = (choice: string | undefined, forms = [COVER, SWITCH]): Setup => ({
  forms,
  rule: AUTOMATIC,
  loadMeta: () => (choice === undefined ? {} : { formChoice: choice }),
})

const foldsOf = (calls: Calls): unknown[] => calls.registers.map((r) => r['fold'])

describe('the declared fold honours the choice of form', () => {
  it('a choice of another listed key declares THAT key, never the automatic one', async () => {
    const calls = await run(withChoice('switch-1'))

    expect(calls.registers.length).toBeGreaterThan(0)
    for (const fold of foldsOf(calls)) {
      expect(fold).toEqual({ type: DeviceType.Switch, primaryChildKey: 'switch-1' })
    }
  })

  it('the container choice declares no fold at all', async () => {
    const calls = await run(withChoice(CONTAINER_FORM_KEY))

    expect(foldsOf(calls).every((fold) => fold === undefined)).toBe(true)
  })

  it('no choice is the provider rule, exactly as today', async () => {
    const calls = await run(withChoice(undefined))

    for (const fold of foldsOf(calls)) expect(fold).toEqual(AUTOMATIC)
  })

  it('a rule that picks no fold stays a container when nothing is chosen', async () => {
    const calls = await run({ ...withChoice(undefined), rule: null })

    expect(foldsOf(calls).every((fold) => fold === undefined)).toBe(true)
  })

  it('a choice the provider no longer lists folds nothing, warns once, and is never another key', async () => {
    const calls = await run(withChoice('gone'))

    expect(calls.registers.length).toBeGreaterThan(1)
    expect(foldsOf(calls).every((fold) => fold === undefined)).toBe(true)
    const warns = vi
      .mocked(calls.logger.warn)
      .mock.calls.filter(([message]) => message.includes('form choice'))
    expect(warns).toHaveLength(1)
    expect(warns[0]?.[1]).toMatchObject({ tags: { deviceId: PARENT_ID } })
  })

  it('every register carries the forms and the key the rule picks, so the core can list them', async () => {
    const calls = await run(withChoice('switch-1'))

    for (const register of calls.registers) {
      expect(register['forms']).toEqual({ forms: [COVER, SWITCH], automatic: 'cover-1' })
    }
    const none = await run({ ...withChoice(undefined), rule: null })
    for (const register of none.registers) {
      expect(register['forms']).toEqual({ forms: [COVER, SWITCH], automatic: CONTAINER_FORM_KEY })
    }
  })

  it('a choice that cannot be read declares no fold and does not guess one', async () => {
    const calls = await run({
      ...withChoice(undefined),
      loadMeta: () => {
        throw new Error('hub busy')
      },
    })

    expect(foldsOf(calls).every((fold) => fold === undefined)).toBe(true)
  })

  it('a provider that lists no forms sends none and keeps its rule whatever a stale choice says', async () => {
    const calls = await run({
      forms: [],
      rule: AUTOMATIC,
      loadMeta: () => ({ formChoice: 'switch-1' }),
    })

    for (const fold of foldsOf(calls)) expect(fold).toEqual(AUTOMATIC)
    expect(calls.registers.every((r) => r['forms'] === undefined)).toBe(true)
  })
})
