/**
 * The CCU's alarm and service messages as gateway faults (planning#985): the
 * hold, the adopted-device split and the failed read, on the real gateway
 * device over a stub device context and facade.
 */
import { type DeviceContext, DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import type { HmSysVar, Homematic } from 'nodehomematic'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceMessage } from '../ccu/ccu-schemas.js'
import { HomematicGatewayDevice } from '../devices/homematic-gateway-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { MESSAGE_FAULT_HOLD_MS } from '../homematic-message-faults.js'
import { RecordingLogger } from './recording-logger.js'

const INT = 'int-1'
const START = 1_700_000_000_000

function message(over: Partial<ServiceMessage>): ServiceMessage {
  return {
    id: 'm1',
    name: null,
    address: null,
    channel: null,
    type: null,
    timestamp: null,
    acknowledgeable: false,
    ...over,
  }
}

function rig() {
  const providers = new Map<string, unknown>()
  const logger = new RecordingLogger()
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: 7,
    stableId: `hm:${INT}:gateway`,
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.Gateway,
      name: 'Casa CCU',
      location: null,
      disabled: false,
      addonId: 'provider-homematic',
      metadata: {},
    },
    persistedConfig: { integrationId: INT, system: 'homematic', nativeId: `${INT}:gateway` },
    initialRuntimeState: {},
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: vi.fn(() => []) },
    persistConfig: vi.fn(async () => {}),
    fetchDevice: vi.fn(async () => ({ deviceState: { setCapSlice: vi.fn(async () => {}) } })),
    devices: { getChildren: vi.fn(async () => []) },
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }, provider: unknown) => {
      providers.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    api: { deviceManager: { setMetadata: { mutate: vi.fn(async () => {}) } } },
    logger,
  } as unknown as DeviceContext
  return { ctx, logger, slice: () => runtime?.getCapState('error') }
}

interface Hub {
  messages: ServiceMessage[]
  failMessages: boolean
}

function publishHub(hub: Hub): void {
  const stub = {
    refreshHub: async (): Promise<void> => {},
    systemVariables: (): HmSysVar[] => [],
    serviceMessages: async (): Promise<ServiceMessage[]> => {
      if (hub.failMessages) throw new Error('rega busy')
      return hub.messages
    },
    devices: () => [],
  }
  homematicFacades.set(INT, stub as unknown as Homematic)
}

function connect(): void {
  homematicFacades.setSession(INT, {
    getInfo: () => ({ status: 'connected' }),
    getConnection: () => ({ host: '192.168.10.40', tls: false }),
  } as unknown as Parameters<typeof homematicFacades.setSession>[1])
}

async function tick(device: HomematicGatewayDevice, ms: number): Promise<void> {
  vi.setSystemTime(START + ms)
  await device.pollFaults()
}

describe('CCU messages as gateway faults', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START)
    connect()
    homematicFacades.setAdoptedAddressSource(async () => new Set(['ADOPTED1']))
  })
  afterEach(() => {
    vi.useRealTimers()
    homematicFacades.clear()
  })

  it('an alarm message becomes a gateway error once held', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    publishHub({ messages: [message({ id: 'a1', name: 'Smoke alarm' })], failMessages: false })
    await tick(device, 0)
    expect(r.slice()).toMatchObject({ active: false })
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    expect(r.slice()).toMatchObject({
      active: true,
      severity: 'error',
      faults: [{ code: 'alarm:Smoke alarm', severity: 'error' }],
    })
    expect(
      r.logger.lines.some(
        (l) => /message fault raised/.test(l.message) && l.tags['deviceId'] === 7,
      ),
    ).toBe(true)
  })

  it('an unadopted UNREACH is a gateway error and an unadopted LOWBAT a warning', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    publishHub({
      messages: [
        message({ id: 'u', name: 'Garden valve', address: 'OTHER01', type: 'UNREACH' }),
        message({ id: 'l', name: 'Door sensor', address: 'OTHER02', type: 'LOWBAT' }),
      ],
      failMessages: false,
    })
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    expect(r.slice()).toMatchObject({
      active: true,
      faults: [
        { code: 'OTHER01:UNREACH', severity: 'error', label: 'Garden valve: Device unreachable' },
        { code: 'OTHER02:LOWBAT', severity: 'warning', label: 'Door sensor: Battery low' },
      ],
    })
  })

  it('an adopted device message is not duplicated on the gateway', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    publishHub({
      messages: [message({ id: 'x', address: 'ADOPTED1', type: 'UNREACH' })],
      failMessages: false,
    })
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    expect(r.slice()).toMatchObject({ active: false, faults: [] })
  })

  it('a message gone before the hold opens no fault, and resolving follows the message', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    const hub: Hub = {
      messages: [message({ id: 'u', address: 'OTHER01', type: 'UNREACH' })],
      failMessages: false,
    }
    publishHub(hub)
    await tick(device, 0)
    hub.messages = []
    await tick(device, 10_000)
    hub.messages = [message({ id: 'u', address: 'OTHER01', type: 'UNREACH' })]
    await tick(device, 20_000)
    await tick(device, 20_000 + MESSAGE_FAULT_HOLD_MS - 1)
    expect(r.slice()).toMatchObject({ active: false })
    await tick(device, 20_000 + MESSAGE_FAULT_HOLD_MS)
    expect(r.slice()).toMatchObject({ active: true })
    hub.messages = []
    await tick(device, 100_000)
    expect(r.slice()).toMatchObject({ active: false })
    expect(r.logger.lines.some((l) => /message fault resolved/.test(l.message))).toBe(true)
  })

  it('a failed read keeps the faults', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    const hub: Hub = {
      messages: [message({ id: 'a1', name: 'Smoke alarm' })],
      failMessages: false,
    }
    publishHub(hub)
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    hub.failMessages = true
    await tick(device, MESSAGE_FAULT_HOLD_MS + 60_000)
    expect(r.slice()).toMatchObject({ active: true, faults: [{ code: 'alarm:Smoke alarm' }] })
  })
})
