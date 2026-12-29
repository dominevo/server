/**
 * The CCU's alarm and service messages as gateway faults (planning#985): the
 * hold, the adopted-device split and the failed read, on the real gateway
 * device over a stub device context and facade.
 */
import { type DeviceContext, DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import type { HmDevice, HmSysVar, Homematic } from 'nodehomematic'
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
  vars?: HmSysVar[]
  devices?: HmDevice[]
}

/** A system variable as the library lists it. */
function sysvar(name: string, type: string, value: boolean): HmSysVar {
  return { id: `v-${name}`, name, type, value, writable: false, isInternal: false }
}

function publishHub(hub: Hub): void {
  const stub = {
    refreshHub: async (): Promise<void> => {},
    systemVariables: (): HmSysVar[] => hub.vars ?? [],
    serviceMessages: async (): Promise<ServiceMessage[]> => {
      if (hub.failMessages) throw new Error('rega busy')
      return hub.messages
    },
    devices: () => hub.devices ?? [],
  }
  homematicFacades.set(INT, stub as unknown as Homematic)
}

function connect(): void {
  homematicFacades.setSession(INT, {
    getInfo: () => ({ status: 'connected' }),
    getConnection: () => ({ host: '192.168.10.40', tls: false }),
    isUnconfirmed: () => false,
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

  it('an ALARM system variable that is on becomes a gateway error once held; WatchDog ones are skipped', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    publishHub({
      messages: [],
      failMessages: false,
      vars: [
        sysvar('Smoke alarm', 'ALARM', true),
        sysvar('Water alarm', 'ALARM', false),
        sysvar('SV WatchDog: no-internet', 'ALARM', true),
        sysvar('Presence', 'LOGIC', true),
      ],
    })
    const codes = (): string[] =>
      (homematicFacades.gatewayFaults(INT) ?? []).map((fault) => fault.code)
    await tick(device, 0)
    expect(codes()).toEqual(['no-internet'])
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    expect(codes()).toEqual(['alarm:Smoke alarm', 'no-internet'])
    expect(homematicFacades.gatewayFaults(INT)?.[0]).toMatchObject({ severity: 'error' })
    expect(
      r.logger.lines.some(
        (l) => /message fault raised/.test(l.message) && l.tags['deviceId'] === 7,
      ),
    ).toBe(true)
  })

  it('a service message with no device is a CCU-level fault, not an alarm', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    publishHub({
      messages: [
        message({ id: 'c1', name: 'CCU', address: null, type: 'CONFIG_PENDING' }),
        message({ id: 'c2', name: 'Odd', address: null, type: 'SOMETHING_NEW' }),
      ],
      failMessages: false,
    })
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    expect(r.slice()).toMatchObject({
      active: true,
      faults: [
        { code: 'ccu:CONFIG_PENDING', severity: 'warning', label: 'CCU: Configuration pending' },
        { code: 'ccu:SOMETHING_NEW', severity: 'warning', label: 'CCU: something new' },
      ],
    })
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

  it('names an unadopted device by its CCU name, never by the raw alarm datapoint', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    publishHub({
      messages: [
        message({
          id: 'a',
          name: 'AL-002C1BE9997991:0.UNREACH',
          address: '002C1BE9997991:0',
          type: 'UNREACH',
        }),
        message({
          id: 'b',
          name: 'AL-003FA0C9B1C7EA:0.UNREACH',
          address: '003FA0C9B1C7EA:0',
          type: 'UNREACH',
        }),
      ],
      failMessages: false,
      devices: [
        { address: '002C1BE9997991', name: 'Pulsante bagno', type: 'HmIP-BSL', channels: [] },
      ],
    })
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    const faults = homematicFacades.gatewayFaults(INT) ?? []
    // the CCU knows the first device by name; the second is named by its address
    expect(faults.map((f) => f.label)).toEqual([
      'Pulsante bagno: Device unreachable',
      '003FA0C9B1C7EA: Device unreachable',
    ])
    for (const fault of faults) {
      expect(fault.label).not.toMatch(/AL-/)
      expect(fault.labelKey).toBe('vocab:fault.homematic.named.unreach')
      expect(fault.labelParams?.['device']).toBeTruthy()
    }
  })

  it('a CCU-level message and an alarm variable carry catalog keys too', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    publishHub({
      messages: [message({ id: 'c1', name: 'CCU', address: null, type: 'CONFIG_PENDING' })],
      failMessages: false,
      vars: [sysvar('Smoke alarm', 'ALARM', true)],
    })
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    const byCode = new Map((homematicFacades.gatewayFaults(INT) ?? []).map((f) => [f.code, f]))
    expect(byCode.get('ccu:CONFIG_PENDING')).toMatchObject({
      label: 'CCU: Configuration pending',
      labelKey: 'vocab:fault.homematic.ccu.configPending',
    })
    expect(byCode.get('alarm:Smoke alarm')).toMatchObject({
      label: 'CCU alarm: Smoke alarm',
      labelKey: 'vocab:fault.homematic.ccuAlarm',
      labelParams: { name: 'Smoke alarm' },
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
      messages: [message({ id: 'u', name: 'Valve', address: 'OTHER01', type: 'UNREACH' })],
      failMessages: false,
      vars: [sysvar('Smoke alarm', 'ALARM', true)],
    }
    publishHub(hub)
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    hub.failMessages = true
    await tick(device, MESSAGE_FAULT_HOLD_MS + 60_000)
    expect(r.slice()).toMatchObject({
      active: true,
      faults: [{ code: 'OTHER01:UNREACH' }, { code: 'alarm:Smoke alarm' }].map((f) =>
        expect.objectContaining(f),
      ),
    })
  })

  it('a failed read before any read answered is unknown and opens nothing', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    publishHub({
      messages: [message({ id: 'u', address: 'OTHER01', type: 'UNREACH' })],
      failMessages: true,
    })
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS * 2)
    expect(r.slice()).toMatchObject({ active: null })
    expect(homematicFacades.gatewayFaults(INT)).toBeNull()
  })

  it('an adoption list that cannot answer changes nothing', async () => {
    const r = rig()
    const device = new HomematicGatewayDevice(r.ctx)
    const hub: Hub = {
      messages: [message({ id: 'u', address: 'OTHER01', type: 'UNREACH' })],
      failMessages: false,
    }
    publishHub(hub)
    await tick(device, 0)
    await tick(device, MESSAGE_FAULT_HOLD_MS)
    expect(r.slice()).toMatchObject({ active: true })
    homematicFacades.setAdoptedAddressSource(async () => null)
    hub.messages = []
    await tick(device, MESSAGE_FAULT_HOLD_MS * 2)
    expect(r.slice()).toMatchObject({ active: true, faults: [{ code: 'OTHER01:UNREACH' }] })
  })
})
