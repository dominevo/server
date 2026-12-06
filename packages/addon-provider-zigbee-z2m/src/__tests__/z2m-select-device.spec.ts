import { DeviceType, type DeviceContext, type IDeviceRuntimeState } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { selectEquipmentOf } from '../z2m-device-config.js'
import { ZigbeeSelectDevice } from '../z2m-select-device.js'
import { z2mHub } from '../z2m-hub.js'
import { knobExposes } from './fixtures/z2m-fixtures.js'
import { FakeNet, ManualTimers, recordingLogger } from './fakes.js'

const INTEGRATION = 'z2m-1'
const IEEE = '0x00124b0000aaaaaa'
const FRIENDLY = 'studio knob'

interface Harness {
  readonly device: ZigbeeSelectDevice
  readonly net: FakeNet
  readonly provider: Record<string, (...args: never[]) => Promise<unknown>>
  readonly slice: () => unknown
}

async function setup(options: readonly string[]): Promise<Harness> {
  let runtime: IDeviceRuntimeState | null = null
  let provider: Harness['provider'] | null = null
  const ctx = {
    id: 11,
    stableId: `provider-zigbee-z2m:${INTEGRATION}:${IEEE}-select-operation_mode`,
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.Control,
      name: 'Operation mode',
      location: null,
      disabled: false,
      addonId: 'provider-zigbee-z2m',
      metadata: {},
    },
    persistedConfig: {
      equipment: selectEquipmentOf(IEEE, 'operation_mode'),
      integrationId: INTEGRATION,
      ieee: IEEE,
      property: 'operation_mode',
      options,
    },
    initialRuntimeState: {},
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: vi.fn(() => []) },
    persistConfig: vi.fn(async () => {}),
    fetchDevice: vi.fn(async () => ({ deviceState: { setCapSlice: vi.fn(async () => {}) } })),
    devices: {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }, p: never) => {
      if (cap.name === 'control') provider = p
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    api: {},
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      child: vi.fn(),
      withTags: vi.fn(),
    },
  } as unknown as DeviceContext
  const net = new FakeNet()
  z2mHub.connect(
    INTEGRATION,
    { host: 'z2m.lan', port: 8080, tls: false, token: null },
    recordingLogger(),
    {
      factory: net.factory,
      timers: new ManualTimers(),
    },
  )
  net.last.open()
  net.last.push('bridge/state', { state: 'online' })
  net.last.push('bridge/devices', [
    {
      ieee_address: IEEE,
      type: 'EndDevice',
      network_address: 1,
      supported: true,
      friendly_name: FRIENDLY,
      disabled: false,
      definition: { model: 'X', vendor: 'V', exposes: knobExposes },
      interviewing: false,
      interview_completed: true,
    },
  ])
  const device = new ZigbeeSelectDevice(ctx)
  await device.onActivate()
  if (provider === null) throw new Error('control provider not registered')
  return {
    device,
    net,
    provider,
    slice: () => {
      if (runtime === null) throw new Error('runtime state not bound')
      return runtime.getCapState('control')
    },
  }
}

afterEach(() => z2mHub.disconnectAll())

describe('ZigbeeSelectDevice', () => {
  it('reads the value from the state the server pushes, with the options of the expose', async () => {
    const h = await setup(['command', 'event'])
    h.net.last.push(FRIENDLY, { operation_mode: 'event' })
    expect(h.slice()).toMatchObject({
      kind: 'select',
      value: 'event',
      options: ['command', 'event'],
    })
  })

  it('setValue publishes <friendly>/set with the property and the value', async () => {
    const h = await setup(['command', 'event'])
    await h.provider['setValue']?.({ control: { kind: 'select', value: 'command' } } as never)
    expect(h.net.last.sentEnvelopes().at(-1)).toEqual({
      topic: `${FRIENDLY}/set`,
      payload: { operation_mode: 'command' },
    })
  })

  it('refuses a value the expose never listed, by name, and publishes nothing', async () => {
    const h = await setup(['command', 'event'])
    const before = h.net.last.sent.length
    await expect(
      h.provider['setValue']?.({ control: { kind: 'select', value: 'turbo' } } as never),
    ).rejects.toThrow(/"turbo" is not an option of operation_mode/)
    expect(h.net.last.sent.length).toBe(before)
  })

  it('refuses a control that is not a select', async () => {
    const h = await setup(['command', 'event'])
    await expect(
      h.provider['setValue']?.({ control: { kind: 'numeric', value: 3 } } as never),
    ).rejects.toThrow(/is a select, not a numeric control/)
  })
})
