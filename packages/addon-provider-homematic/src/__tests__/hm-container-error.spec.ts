/**
 * A Homematic device's own faults, from its MAINTENANCE channel, on the `error`
 * cap of its container: cold until a service flag has a value, then driven by
 * the CCU's value events, and never declared by a device with no MAINTENANCE.
 */
import { type DeviceContext, DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import type { HmDevice, Homematic, ValueChangedEvent } from 'nodehomematic'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HmContainerDevice } from '../devices/hm-container-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { hmDataPoint, hmDevice } from './hm-test-fixtures.js'
import { RecordingLogger } from './recording-logger.js'

const INT = 'hm_001'
const ADDRESS = '00315F298E5A18'

interface Rig {
  readonly ctx: DeviceContext
  readonly declared: string[]
  readonly providers: Map<string, unknown>
  readonly logger: RecordingLogger
  readonly slice: () => unknown
}

function rig(): Rig {
  let runtime: IDeviceRuntimeState | null = null
  const declared: string[] = []
  const providers = new Map<string, unknown>()
  const logger = new RecordingLogger()
  // A DeviceContext is the kernel's own object; the spec supplies only what the container reads.
  const ctx = {
    id: 9,
    stableId: `hm:${INT}:${ADDRESS}`,
    parentDeviceId: null,
    deviceMeta: {
      id: 9,
      stableId: `hm:${INT}:${ADDRESS}`,
      addonId: 'provider-homematic',
      type: DeviceType.Container,
      name: 'Valve',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: { address: ADDRESS, integrationId: INT },
    initialRuntimeState: {},
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }, provider: unknown) => {
      declared.push(cap.name)
      providers.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    api: { deviceManager: {}, alerts: undefined },
    logger,
  } as unknown as DeviceContext
  return { ctx, declared, providers, logger, slice: () => runtime?.getCapState('error') }
}

type Handler = (event: ValueChangedEvent) => void

function publishDevice(device: HmDevice | null): Handler {
  const handlers: Handler[] = []
  const stub = {
    devices: () => (device === null ? [] : [device]),
    customEntities: () => [],
    on: (name: string, handler: Handler) => {
      if (name === 'valueChanged') handlers.push(handler)
      return () => undefined
    },
  }
  homematicFacades.set(INT, stub as unknown as Homematic)
  return (event) => {
    for (const handler of handlers) handler(event)
  }
}

function maintenance(values: Record<string, boolean | null>): HmDevice {
  return hmDevice({
    address: ADDRESS,
    type: 'HmIP-eTRV',
    channels: [
      {
        address: `${ADDRESS}:0`,
        index: 0,
        type: 'MAINTENANCE',
        dataPoints: Object.entries(values).map(([parameter, value]) =>
          hmDataPoint({ parameter, type: 'BOOL', value }),
        ),
      },
    ],
  })
}

function event(parameter: string, value: boolean, device = ADDRESS): ValueChangedEvent {
  return {
    dpId: `dp:${parameter.toLowerCase()}`,
    device,
    channel: `${device}:0`,
    parameter,
    value,
    prevValue: !value,
    ts: 1_786_260_613_643,
  }
}

afterEach(() => {
  homematicFacades.clear()
})

describe('HmContainerDevice error cap', () => {
  it('declares the cap and stays unknown while the flags have no value', () => {
    publishDevice(maintenance({ UNREACH: null, LOW_BAT: null }))
    const r = rig()
    new HmContainerDevice(r.ctx)
    expect(r.declared).toContain('error')
    expect(r.slice()).toMatchObject({ active: null, code: null })
  })

  it('publishes the faults the snapshot already carries', () => {
    publishDevice(maintenance({ UNREACH: false, STICKY_UNREACH: true }))
    const r = rig()
    new HmContainerDevice(r.ctx)
    expect(r.slice()).toMatchObject({ active: true, code: 'STICKY_UNREACH', severity: 'warning' })
  })

  it('does not raise a low battery as a device fault: the battery state carries it', async () => {
    publishDevice(maintenance({ UNREACH: false, LOW_BAT: true }))
    const r = rig()
    new HmContainerDevice(r.ctx)
    expect(r.slice()).toMatchObject({ active: false, code: null })
    const drops = r.logger.lines.filter((l) => /low battery not raised/.test(l.message))
    expect(drops).toHaveLength(1)
    expect(drops[0]?.level).toBe('debug')
    expect(drops[0]?.tags['deviceId']).toBe(9)
  })

  it('still raises UNREACH beside a low battery, and clears it without the battery', async () => {
    const emit = publishDevice(maintenance({ UNREACH: false, LOW_BAT: true }))
    const r = rig()
    new HmContainerDevice(r.ctx)
    emit(event('UNREACH', true))
    await vi.waitFor(() =>
      expect(r.slice()).toMatchObject({
        active: true,
        code: 'UNREACH',
        faults: [{ code: 'UNREACH' }],
      }),
    )
    emit(event('UNREACH', false))
    await vi.waitFor(() => expect(r.slice()).toMatchObject({ active: false, code: null }))
  })

  it('follows the CCU events: raised, ranked, then cleared', async () => {
    const emit = publishDevice(maintenance({ UNREACH: false, LOW_BAT: false }))
    const r = rig()
    new HmContainerDevice(r.ctx)
    expect(r.slice()).toMatchObject({ active: false })
    emit(event('STICKY_UNREACH', true))
    emit(event('UNREACH', true))
    await vi.waitFor(() =>
      expect(r.slice()).toMatchObject({
        active: true,
        code: 'UNREACH',
        faults: [{ code: 'UNREACH' }, { code: 'STICKY_UNREACH' }],
      }),
    )
    emit(event('UNREACH', false))
    emit(event('STICKY_UNREACH', false))
    await vi.waitFor(() => expect(r.slice()).toMatchObject({ active: false, code: null }))
  })

  it('ignores the events of another device and of other channels', async () => {
    const emit = publishDevice(maintenance({ UNREACH: false }))
    const r = rig()
    new HmContainerDevice(r.ctx)
    emit(event('UNREACH', true, '00000000000001'))
    emit({ ...event('UNREACH', true), channel: `${ADDRESS}:1` })
    await Promise.resolve()
    expect(r.slice()).toMatchObject({ active: false })
  })

  it('declares no error cap for a device without a MAINTENANCE channel', () => {
    publishDevice(hmDevice({ address: ADDRESS, type: 'HmIP-BRC2', channels: [] }))
    const r = rig()
    new HmContainerDevice(r.ctx)
    expect(r.declared).not.toContain('error')
  })
})

describe('HmContainerDevice error.acknowledgeFault', () => {
  interface Message {
    id: string
    address: string
    type: string
    acknowledgeable: boolean
  }

  function setup(flags: Record<string, boolean | null>, messages: Message[]) {
    publishDevice(maintenance(flags))
    const acked: string[] = []
    const refreshed = vi.fn(async () => {})
    const stub = {
      devices: () => [maintenance(flags)],
      customEntities: () => [],
      on: () => () => undefined,
      serviceMessages: async () => messages,
      acknowledgeServiceMessage: async (id: string) => {
        acked.push(id)
      },
      refreshHub: refreshed,
    }
    homematicFacades.set(INT, stub as unknown as Homematic)
    const r = rig()
    new HmContainerDevice(r.ctx)
    const ack = async (faultCode: string): Promise<unknown> => {
      const fn: unknown = Reflect.get(r.providers.get('error') ?? {}, 'acknowledgeFault')
      if (typeof fn !== 'function') throw new Error('no error.acknowledgeFault registered')
      return fn({ deviceId: 9, faultCode })
    }
    return { r, acked, refreshed, ack }
  }

  const msg = (id: string, type: string, address = ADDRESS, acknowledgeable = true): Message => ({
    id,
    address: `${address}:0`,
    type,
    acknowledgeable,
  })

  it('declares only the faults a CCU service message can confirm as acknowledgeable', async () => {
    const { r } = setup({ UNREACH: false, STICKY_UNREACH: false }, [])
    const fn: unknown = Reflect.get(r.providers.get('error') ?? {}, 'listFaultTypes')
    if (typeof fn !== 'function') throw new Error('no listFaultTypes')
    const out: { types: { code: string; acknowledgeable: boolean }[] } = await fn({ deviceId: 9 })
    const ack = (code: string): boolean | undefined =>
      out.types.find((t) => t.code === code)?.acknowledgeable
    expect(ack('STICKY_UNREACH')).toBe(true)
    expect(ack('LOW_BAT')).toBeUndefined()
    expect(ack('STICKY_UNREACH')).toBe(true)
    expect(ack('UNREACH')).toBe(false)
    expect(ack('DUTY_CYCLE')).toBe(false)
  })

  it("acknowledges this device's service messages of that code, and no other", async () => {
    const { r, acked, refreshed, ack } = setup({ UNREACH: false, STICKY_UNREACH: true }, [
      msg('1', 'STICKY_UNREACH'),
      msg('2', 'STICKY_UNREACH', '00000000000001'),
      msg('3', 'UNREACH'),
      msg('4', 'STICKY_UNREACH', ADDRESS, false),
    ])
    expect(await ack('STICKY_UNREACH')).toEqual({ outcome: 'acknowledged' })
    expect(acked).toEqual(['1'])
    expect(refreshed).toHaveBeenCalled()
    expect(
      r.logger.lines.some((l) => /acknowledged/.test(l.message) && l.tags['deviceId'] === 9),
    ).toBe(true)
  })

  it('a fault that is not on is not-active and acknowledges nothing', async () => {
    const { acked, ack } = setup({ UNREACH: false, STICKY_UNREACH: false }, [
      msg('1', 'STICKY_UNREACH'),
    ])
    expect(await ack('STICKY_UNREACH')).toEqual({ outcome: 'not-active' })
    expect(acked).toEqual([])
  })

  it('a fault with no acknowledgeable service message on the CCU is unsupported', async () => {
    const { acked, ack } = setup({ UNREACH: false, STICKY_UNREACH: true }, [])
    expect(await ack('STICKY_UNREACH')).toEqual({ outcome: 'unsupported' })
    expect(acked).toEqual([])
  })
})
