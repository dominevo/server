/**
 * The CCU box, built on a stub device context (the one boundary a spec has to
 * fake): what it registers, how it follows the integration's session, and what
 * it refuses to claim.
 */
import { type DeviceContext, DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import type { HmAlarmAcknowledge, HmSysVar, HmValue, Homematic } from 'nodehomematic'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HomematicConfig } from '../config.js'
import { HomematicGatewayDevice } from '../devices/homematic-gateway-device.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { RadioActivityTracker } from '../homematic-radio-silent.js'
import type { HmSessionInfo, HmSessionStatus } from '../homematic-integration-manager.js'
import { RecordingLogger } from './recording-logger.js'

const INT = 'int-1'

interface Rig {
  readonly ctx: DeviceContext
  readonly providers: Map<string, unknown>
  readonly logger: RecordingLogger
  readonly setMetadata: ReturnType<typeof vi.fn>
  readonly errorSlice: () => unknown
}

function rig(config: Record<string, unknown>): Rig {
  const providers = new Map<string, unknown>()
  const logger = new RecordingLogger()
  const setMetadata = vi.fn(async () => {})
  let runtime: IDeviceRuntimeState | null = null
  // A DeviceContext is the kernel's own object; the spec supplies only what this device reads.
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
    persistedConfig: config,
    initialRuntimeState: {},
    eventBus: {
      emit: vi.fn(),
      subscribe: vi.fn(() => () => {}),
      getRecent: vi.fn(() => []),
    },
    persistConfig: vi.fn(async () => {}),
    fetchDevice: vi.fn(async () => ({
      deviceState: { setCapSlice: vi.fn(async () => {}) },
    })),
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
    api: { deviceManager: { setMetadata: { mutate: setMetadata } } },
    logger,
  } as unknown as DeviceContext
  return {
    ctx,
    providers,
    logger,
    setMetadata,
    errorSlice: () => runtime?.getCapState('error'),
  }
}

const gatewayConfig = {
  integrationId: INT,
  system: 'homematic',
  nativeId: `${INT}:gateway`,
}

async function callCap(
  providers: Map<string, unknown>,
  cap: string,
  method: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const fn: unknown = Reflect.get(providers.get(cap) ?? {}, method)
  if (typeof fn !== 'function') throw new Error(`no ${cap}.${method} registered`)
  return fn(input)
}

/** A session whose status the spec flips; it satisfies the resolver's session view structurally. */
class FakeSession {
  status: HmSessionStatus = 'connected'
  constructor(private readonly connection: Pick<HomematicConfig, 'host' | 'tls'>) {}
  isUnconfirmed(): boolean {
    return false
  }
  getConnection(): HomematicConfig {
    return {
      host: this.connection.host,
      tls: this.connection.tls,
      enableHmipRf: true,
      enableBidcosRf: false,
      enableGroups: false,
      enableBidcosWired: false,
      callbackHost: '',
      callbackPort: 2128,
      username: '',
      password: '',
    }
  }
  getInfo(): HmSessionInfo {
    return {
      id: INT,
      name: 'Casa CCU',
      kind: 'homematic',
      status: this.status,
      interfaces: [],
      info: {},
      lastCheckedAt: null,
      error: null,
    }
  }
}

function publish(connection: Pick<HomematicConfig, 'host' | 'tls'>): FakeSession {
  const session = new FakeSession(connection)
  homematicFacades.setSession(INT, session)
  return session
}

afterEach(() => {
  homematicFacades.clear()
})

describe('HomematicGatewayDevice', () => {
  it('is a Gateway that advertises the admin link and nothing the CCU cannot do', () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    expect(device.features).toEqual([])
    const caps = [...r.providers.keys()]
    expect(caps).toContain('device-admin-link')
    expect(caps).not.toContain('reboot')
    expect(caps).not.toContain('update')
  })

  it('links to the CCU WebUI over http or https per the integration, and to nothing while it is not running', async () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    expect(
      await callCap(r.providers, 'device-admin-link', 'getAdminLink', {
        deviceId: 7,
      }),
    ).toBeNull()
    publish({ host: '192.168.10.40', tls: false })
    expect(
      await callCap(r.providers, 'device-admin-link', 'getAdminLink', {
        deviceId: 7,
      }),
    ).toMatchObject({
      url: 'http://192.168.10.40/',
      host: '192.168.10.40',
      label: 'CCU WebUI',
    })
    publish({ host: '192.168.10.40', tls: true })
    expect(
      await callCap(r.providers, 'device-admin-link', 'getAdminLink', {
        deviceId: 7,
      }),
    ).toMatchObject({ url: 'https://192.168.10.40/' })
  })

  it('rejects an admin-link request aimed at another device', async () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    await expect(
      callCap(r.providers, 'device-admin-link', 'getAdminLink', {
        deviceId: 99,
      }),
    ).rejects.toThrow(/mismatch/)
  })

  it('never puts the WebUI password in the link', async () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const link = await callCap(r.providers, 'device-admin-link', 'getAdminLink', { deviceId: 7 })
    expect(JSON.stringify(link)).not.toContain('secret')
  })

  it('follows the session and writes its host once', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    const ours = (): unknown[][] =>
      r.setMetadata.mock.calls.filter((c) => JSON.stringify(c).includes('eQ-3'))
    expect(device.online).toBe(false)
    const session = publish({ host: '192.168.10.40', tls: false })
    await device.onActivate()
    expect(device.online).toBe(true)
    expect(ours()).toEqual([
      [
        {
          deviceId: 7,
          patch: {
            manufacturer: 'eQ-3',
            model: 'CCU3 / RaspberryMatic',
            ip: '192.168.10.40',
          },
        },
      ],
    ])
    // a state change that altered nothing about the box writes nothing
    homematicFacades.emitSnapshot(INT)
    await Promise.resolve()
    expect(ours()).toHaveLength(1)
    // the session drops: the box reads offline, and the transition is logged on the device
    session.status = 'disconnected'
    homematicFacades.emitSnapshot(INT)
    await vi.waitFor(() => expect(device.online).toBe(false))
    expect(
      r.logger.lines.some(
        (l) => l.message === 'Homematic gateway offline' && l.tags['deviceId'] === 7,
      ),
    ).toBe(true)
    await device.removeDevice()
  })

  it('stops following the session once removed', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    const session = publish({ host: '192.168.10.40', tls: false })
    await device.onActivate()
    await device.removeDevice()
    session.status = 'disconnected'
    homematicFacades.emitSnapshot(INT)
    await Promise.resolve()
    expect(device.online).toBe(true)
  })
})

// ── the CCU's own faults: WatchDog system variables on the `error` cap ──────────

function sysvar(name: string, value: HmValue): HmSysVar {
  return {
    id: name,
    name,
    type: 'LOGIC',
    value,
    writable: false,
    isInternal: false,
  }
}

interface FakeHub {
  vars: HmSysVar[]
  failRefresh: boolean
  refreshes: number
}

/** The two facade calls the gateway reads system variables through (the documented stub boundary). */
function publishHub(hub: FakeHub): void {
  const stub = {
    refreshHub: async (): Promise<void> => {
      hub.refreshes += 1
      if (hub.failRefresh) throw new Error('rega unreachable')
    },
    systemVariables: (): HmSysVar[] => hub.vars,
  }
  homematicFacades.set(INT, stub as unknown as Homematic)
}

describe('HomematicGatewayDevice error cap', () => {
  const watchdog = (key: string, value: HmValue): HmSysVar => sysvar(`SV WatchDog: ${key}`, value)
  const hubWith = (vars: HmSysVar[]): FakeHub => ({
    refreshes: 0,
    failRefresh: false,
    vars,
  })

  it('declares the cap and stays unknown (never "no fault") before the first read', () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    expect(r.providers.has('error')).toBe(true)
    expect(r.errorSlice()).toMatchObject({
      active: null,
      code: null,
      lastFetchedAt: 0,
    })
  })

  it('serves its WatchDog codes through error.listFaultTypes', async () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    expect(await callCap(r.providers, 'error', 'listFaultTypes', { deviceId: 7 })).toMatchObject({
      types: expect.arrayContaining([
        {
          code: 'hb-rf-eth-connection',
          label: 'HB-RF-ETH connection lost',
          labelKey: 'vocab:fault.homematic.hbRfEthConnection',
          severity: 'error',
          acknowledgeable: true,
        },
      ]),
    })
  })

  it('publishes each WatchDog variable that is on as a fault, the error tier first', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    publishHub(
      hubWith([
        watchdog('no-internet', true),
        watchdog('hb-rf-eth-connection', true),
        watchdog('low-voltage', false),
      ]),
    )
    await device.pollFaults()
    expect(r.errorSlice()).toMatchObject({
      active: true,
      code: 'hb-rf-eth-connection',
      severity: 'error',
      faults: [{ code: 'hb-rf-eth-connection' }, { code: 'no-internet' }],
    })
  })

  it('clears when the variables turn off', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const hub = hubWith([watchdog('hb-rf-eth-connection', true)])
    publishHub(hub)
    await device.pollFaults()
    expect(r.errorSlice()).toMatchObject({ active: true })
    hub.vars = [watchdog('hb-rf-eth-connection', false)]
    await device.pollFaults()
    expect(r.errorSlice()).toMatchObject({
      active: false,
      code: null,
      faults: [],
    })
  })

  it('declares only the WatchDog alarms as acknowledgeable, never the radio-derived faults', async () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    const out = await callCap(r.providers, 'error', 'listFaultTypes', {
      deviceId: 7,
    })
    const types = (out as { types: { code: string; acknowledgeable: boolean }[] }).types
    expect(types.find((t) => t.code === 'hb-rf-eth-connection')?.acknowledgeable).toBe(true)
    expect(types.find((t) => t.code === 'radio-silent')?.acknowledgeable).toBe(false)
    expect(types.find((t) => t.code === 'radio-unreachable')?.acknowledgeable).toBe(false)
  })

  describe('error.acknowledgeFault', () => {
    async function ackRig(vars: HmSysVar[]) {
      const r = rig(gatewayConfig)
      const device = new HomematicGatewayDevice(r.ctx)
      publish({ host: '192.168.10.40', tls: false })
      const written: [string, HmValue][] = []
      const hub = hubWith(vars)
      const stub = {
        refreshHub: async (): Promise<void> => {
          hub.refreshes += 1
        },
        systemVariables: (): HmSysVar[] => hub.vars,
        acknowledgeAlarm: async (name: string): Promise<HmAlarmAcknowledge> => {
          written.push([name, false])
          hub.vars = hub.vars.map((v) => (v.name === name ? { ...v, value: false } : v))
          return { name, alState: 'false', value: false }
        },
      }
      homematicFacades.set(INT, stub as unknown as Homematic)
      await device.pollFaults()
      const ack = (faultCode: string): Promise<unknown> =>
        callCap(r.providers, 'error', 'acknowledgeFault', {
          deviceId: 7,
          faultCode,
        })
      return { r, written, ack }
    }

    it('clears the WatchDog variable of an active alarm and republishes the cleared state', async () => {
      const { r, written, ack } = await ackRig([watchdog('hb-rf-eth-connection', true)])
      expect(await ack('hb-rf-eth-connection')).toEqual({
        outcome: 'acknowledged',
      })
      expect(written).toEqual([['SV WatchDog: hb-rf-eth-connection', false]])
      expect(r.errorSlice()).toMatchObject({ active: false })
      expect(
        r.logger.lines.some((l) => /acknowledged/.test(l.message) && l.tags['deviceId'] === 7),
      ).toBe(true)
    })

    it('an alarm that is not on is not-active and writes nothing', async () => {
      const { written, ack } = await ackRig([
        watchdog('hb-rf-eth-connection', true),
        watchdog('low-voltage', false),
      ])
      expect(await ack('low-voltage')).toEqual({ outcome: 'not-active' })
      expect(written).toEqual([])
    })

    it('a fault derived from radio behaviour cannot be confirmed from here', async () => {
      const { written, ack } = await ackRig([watchdog('hb-rf-eth-connection', true)])
      expect(await ack('radio-silent')).toEqual({ outcome: 'unsupported' })
      expect(written).toEqual([])
    })
  })

  it('a failed read changes nothing and says so on the device', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const hub = hubWith([watchdog('hb-rf-eth-connection', true)])
    publishHub(hub)
    await device.pollFaults()
    hub.failRefresh = true
    await device.pollFaults()
    expect(r.errorSlice()).toMatchObject({
      active: true,
      code: 'hb-rf-eth-connection',
    })
    expect(
      r.logger.lines.some(
        (l) =>
          l.level === 'warn' && /fault read failed/.test(l.message) && l.tags['deviceId'] === 7,
      ),
    ).toBe(true)
  })

  it('stays unknown when no read succeeded, and when the CCU has no WatchDog variable', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    publishHub({ refreshes: 0, failRefresh: true, vars: [] })
    await device.pollFaults()
    expect(r.errorSlice()).toMatchObject({ active: null })
    publishHub(hubWith([sysvar('Presence', true)]))
    await device.pollFaults()
    expect(r.errorSlice()).toMatchObject({ active: null })
    expect(
      r.logger.lines.some((l) => /no WatchDog/.test(l.message) && l.tags['deviceId'] === 7),
    ).toBe(true)
  })

  it('reads nothing while the session is down, and logs the skip', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    const session = publish({ host: '192.168.10.40', tls: false })
    session.status = 'disconnected'
    const hub = hubWith([])
    publishHub(hub)
    await device.pollFaults()
    expect(hub.refreshes).toBe(0)
    expect(r.logger.lines.some((l) => /skipped/.test(l.message) && l.tags['deviceId'] === 7)).toBe(
      true,
    )
  })
})

// ── the core reads the CCU, the device owns no clock (D1062) ────────────────────

describe('HomematicGatewayDevice state refresh (D1062)', () => {
  const faultVar = (on: boolean): HmSysVar => sysvar('SV WatchDog: hb-rf-eth-connection', on)
  const refresh = (providers: Map<string, unknown>): Promise<unknown> =>
    callCap(providers, 'device-state-refresh', 'refresh', {
      deviceId: 7,
      deviceIds: [7],
      reason: 'interval',
    })

  it('declares a polled gateway (push none, 30 s) under its integration', () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    const call = vi
      .mocked(r.ctx.registerNativeCap)
      .mock.calls.find(([cap]) => cap.name === 'device-state-refresh')
    expect(call?.[2]).toMatchObject({
      stateRefresh: {
        integrationId: INT,
        minIntervalMs: 30_000,
        push: 'none',
        batch: false,
      },
    })
  })

  it('a refresh reads the WatchDog variables into the error slice', async () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const hub: FakeHub = {
      refreshes: 0,
      failRefresh: false,
      vars: [faultVar(true)],
    }
    publishHub(hub)
    await refresh(r.providers)
    expect(hub.refreshes).toBe(1)
    expect(r.errorSlice()).toMatchObject({
      active: true,
      code: 'hb-rf-eth-connection',
    })
  })

  it('a refresh the CCU cannot serve fails, so the core backs off; the previous reading stands', async () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    const session = publish({ host: '192.168.10.40', tls: false })
    const hub: FakeHub = {
      refreshes: 0,
      failRefresh: false,
      vars: [faultVar(true)],
    }
    publishHub(hub)
    await refresh(r.providers)
    hub.failRefresh = true
    await expect(refresh(r.providers)).rejects.toThrow(/rega unreachable/)
    session.status = 'disconnected'
    await expect(refresh(r.providers)).rejects.toThrow(/not connected/)
    expect(r.errorSlice()).toMatchObject({
      active: true,
      code: 'hb-rf-eth-connection',
    })
  })

  it('a refresh and a snapshot-triggered read in flight together read the CCU once', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const hub: FakeHub = {
      refreshes: 0,
      failRefresh: false,
      vars: [faultVar(true)],
    }
    publishHub(hub)
    await Promise.all([refresh(r.providers), device.pollFaults()])
    expect(hub.refreshes).toBe(1)
  })

  it('a post-write refresh awaits the read in flight and then reads again (never skipped)', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const hub: FakeHub = {
      refreshes: 0,
      failRefresh: false,
      vars: [faultVar(true)],
    }
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // like the library: a refresh fetches the CCU's state when it STARTS and
    // installs it when it finishes, so a read begun before the write is stale
    let snapshot: HmSysVar[] = []
    const stub = {
      refreshHub: async (): Promise<void> => {
        hub.refreshes += 1
        const fetched = hub.vars
        if (hub.refreshes === 1) await gate
        snapshot = fetched
      },
      systemVariables: (): HmSysVar[] => snapshot,
    }
    homematicFacades.set(INT, stub as unknown as Homematic)
    const inFlight = device.pollFaults()
    // the operator's write lands while that read is still running: the CCU now says "no fault"
    hub.vars = [faultVar(false)]
    const after = device.refreshAfterWrite()
    release()
    await after
    await inFlight
    expect(hub.refreshes).toBe(2)
    expect(r.errorSlice()).toMatchObject({ active: false })
  })

  it('owns no timer: nothing is read while time passes', async () => {
    vi.useFakeTimers()
    try {
      const r = rig(gatewayConfig)
      const device = new HomematicGatewayDevice(r.ctx)
      publish({ host: '192.168.10.40', tls: false })
      const hub: FakeHub = {
        refreshes: 0,
        failRefresh: false,
        vars: [faultVar(false)],
      }
      publishHub(hub)
      await device.onActivate()
      const afterActivation = hub.refreshes
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      expect(hub.refreshes).toBe(afterActivation)
      await device.removeDevice()
    } finally {
      vi.useRealTimers()
    }
  })
})

// ── the radio-side sources: mass unreachable, radio silence ─────

describe('HomematicGatewayDevice radio sources', () => {
  function publishRadioHub(ccuSerial: string, addresses: readonly string[]): void {
    const stub = {
      refreshHub: async (): Promise<void> => {},
      systemVariables: (): HmSysVar[] => [],
      ccuInfo: async () => ({ serial: ccuSerial }),
      serviceMessages: async () => [],
      devices: () =>
        addresses.map((address) => ({
          address,
          channels: [{ dataPoints: [{ id: radioEventId(address) }] }],
        })),
    }
    homematicFacades.set(INT, stub as unknown as Homematic)
  }

  /** The library's data-point id of a switch channel on the HmIP-RF interface. */
  function radioEventId(address: string): string {
    return `ccu-hmip-rf:${address}:1:values:state`.toLowerCase()
  }

  it('publishes unknown (not the stale answer) when no source answers any more', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const addresses = Array.from({ length: 6 }, (_, n) => `000A9D89A7AF${10 + n}`)
    publishRadioHub('5A4993F711', addresses)
    homematicFacades.setRadioActivity(INT, new RadioActivityTracker(Date.now() - 60 * 60_000))
    await device.pollFaults()
    expect(homematicFacades.gatewayFaults(INT)?.map((f) => f.code)).toEqual(['radio-silent'])
    homematicFacades.setRadioActivity(INT, null)
    const broken = {
      refreshHub: async (): Promise<void> => {},
      systemVariables: (): HmSysVar[] => [],
      serviceMessages: async () => {
        throw new Error('CCU busy')
      },
      devices: () => [],
    }
    homematicFacades.set(INT, broken as unknown as Homematic)
    await device.pollFaults()
    expect(homematicFacades.gatewayFaults(INT)).toBeNull()
  })

  it('raises radio-silent on silence and clears on the next radio event', async () => {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const addresses = Array.from({ length: 6 }, (_, n) => `000A9D89A7AF${10 + n}`)
    publishRadioHub('5A4993F711', addresses)
    const tracker = new RadioActivityTracker(Date.now() - 60 * 60_000)
    homematicFacades.setRadioActivity(INT, tracker)
    await device.pollFaults()
    expect(r.errorSlice()).toMatchObject({
      active: true,
      code: 'radio-silent',
    })
    tracker.record(radioEventId(addresses[0] ?? ''), Date.now())
    await device.pollFaults()
    expect(r.errorSlice()).toMatchObject({ active: false })
  })

  it('declares the derived faults through error.listFaultTypes', async () => {
    const r = rig(gatewayConfig)
    new HomematicGatewayDevice(r.ctx)
    expect(await callCap(r.providers, 'error', 'listFaultTypes', { deviceId: 7 })).toMatchObject({
      types: expect.arrayContaining([
        {
          code: 'radio-unreachable',
          label: 'Several radio devices became unreachable',
          labelKey: 'vocab:fault.homematic.radioUnreachable',
          severity: 'error',
          acknowledgeable: false,
        },
        {
          code: 'radio-silent',
          label: 'No radio events received',
          labelKey: 'vocab:fault.homematic.radioSilent',
          severity: 'error',
          acknowledgeable: false,
        },
      ]),
    })
  })
})

// ── system variables as children (planning#970, read-only) ──────────────────────

describe('HomematicGatewayDevice system variable children', () => {
  const presence: HmSysVar = {
    id: '1001',
    name: 'Presence',
    type: 'LOGIC',
    value: true,
    writable: false,
    isInternal: false,
  }
  const grid: HmSysVar = {
    id: '1002',
    name: 'Grid power',
    type: 'FLOAT',
    value: 40,
    unit: 'W',
    min: 0,
    max: 9000,
    writable: false,
    isInternal: false,
  }
  const alarm: HmSysVar = {
    ...presence,
    id: '1003',
    name: 'Water alarm',
    type: 'ALARM',
  }

  /** The kernel's reconcile, as the spec sees it: counted, never run. */
  function armed(device: HomematicGatewayDevice): {
    readonly count: () => number
  } {
    const reprobe = vi.fn(async () => {})
    device._kernelReprobe = reprobe
    return { count: () => reprobe.mock.calls.length }
  }

  /** The children the kernel already holds under the gateway (the one stub boundary). */
  function existing(r: Rig, stableIds: readonly string[]): void {
    vi.spyOn(r.ctx.devices, 'getChildren').mockResolvedValue(
      stableIds.map((stableId) => ({ stableId })) as unknown as Awaited<
        ReturnType<DeviceContext['devices']['getChildren']>
      >,
    )
  }

  function names(answer: ReturnType<HomematicGatewayDevice['getAccessoryChildren']>): string[] {
    if (!('kind' in answer) || answer.kind !== 'complete')
      throw new Error('expected a complete read')
    return answer.children.map((c) => c.meta.name ?? '')
  }

  async function ready(vars: HmSysVar[], picks: readonly string[] | null) {
    const r = rig(gatewayConfig)
    const device = new HomematicGatewayDevice(r.ctx)
    publish({ host: '192.168.10.40', tls: false })
    const hub: FakeHub = { refreshes: 0, failRefresh: false, vars }
    publishHub(hub)
    if (picks !== null) homematicFacades.setSysVarPicks(INT, picks)
    return { r, device, hub }
  }

  it('says nothing is known until the pick list and a CCU read exist, and removes nothing meanwhile', async () => {
    const { device } = await ready([presence], null)
    expect(device.getAccessoryChildren()).toMatchObject({ kind: 'unknown' })
    homematicFacades.setSysVarPicks(INT, ['1001'])
    expect(device.getAccessoryChildren()).toMatchObject({ kind: 'unknown' })
  })

  it('an empty pick list is a complete empty list: no variable becomes a device by default', async () => {
    const { device } = await ready([presence, grid], [])
    await device.pollFaults()
    expect(device.getAccessoryChildren()).toEqual({
      kind: 'complete',
      children: [],
    })
  })

  it('a picked variable becomes one child keyed on the CCU id, with unit, bounds and kind', async () => {
    const { device } = await ready([presence, grid, alarm], ['1002', '1003'])
    await device.pollFaults()
    const answer = device.getAccessoryChildren()
    expect(names(answer)).toEqual(['Grid power'])
    if (!('kind' in answer) || answer.kind !== 'complete') throw new Error('expected complete')
    expect(answer.children[0]).toMatchObject({
      stableIdSuffix: 'sysvar-1002',
      config: {
        sysVarId: '1002',
        kind: 'numeric',
        unit: 'W',
        min: 0,
        max: 9000,
      },
      meta: { type: DeviceType.Sensor, linkDeviceId: 7 },
    })
  })

  it('a CCU that listed no variable while some are picked is unknown, never "all removed" (D49)', async () => {
    const { device } = await ready([presence], ['1001'])
    await device.pollFaults()
    expect(names(device.getAccessoryChildren())).toEqual(['Presence'])
    homematicFacades.setSystemVariables(INT, [])
    expect(device.getAccessoryChildren()).toMatchObject({ kind: 'unknown' })
  })

  it('a failed CCU read publishes nothing to the children and keeps the last answer', async () => {
    const { device, hub } = await ready([presence], ['1001'])
    const seen: number[] = []
    homematicFacades.onSystemVariables(INT, (vars) => seen.push(vars.length))
    await device.pollFaults()
    hub.failRefresh = true
    hub.vars = []
    await device.pollFaults()
    expect(seen).toEqual([1])
    expect(names(device.getAccessoryChildren())).toEqual(['Presence'])
  })

  it('one CCU read serves every child and offers the names to the form', async () => {
    const { device } = await ready([presence, grid, alarm], ['1001', '1002'])
    const offered: (readonly { value: string; label: string }[])[] = []
    homematicFacades.setSysVarCatalogSink((_id, list) => offered.push(list))
    const seen: HmSysVar[][] = []
    homematicFacades.onSystemVariables(INT, (vars) => seen.push([...vars]))
    homematicFacades.onSystemVariables(INT, (vars) => seen.push([...vars]))
    await device.pollFaults()
    expect(seen).toHaveLength(2)
    expect(offered).toEqual([
      [
        { value: '1002', label: 'Grid power' },
        { value: '1001', label: 'Presence' },
      ],
    ])
  })

  it('asks the kernel to reconcile when the picks change, and once more while an unwanted child remains', async () => {
    const { r, device } = await ready([presence, grid], ['1001'])
    const kernel = armed(device)
    existing(r, [])
    await device.pollFaults()
    await vi.waitFor(() => expect(kernel.count()).toBe(1))
    // nothing changed: no second reconcile
    await device.pollFaults()
    await Promise.resolve()
    expect(kernel.count()).toBe(1)
    // Presence is unpicked: reconcile, and again on the next read while its child is still there
    existing(r, ['hm:int-1:gateway-sysvar-1001'])
    homematicFacades.setSysVarPicks(INT, [])
    await device.pollFaults()
    await vi.waitFor(() => expect(kernel.count()).toBe(2))
    await device.pollFaults()
    await vi.waitFor(() => expect(kernel.count()).toBe(3))
    existing(r, [])
    await device.pollFaults()
    await Promise.resolve()
    expect(kernel.count()).toBe(3)
  })

  it('a rename on the CCU keeps the child: same device id, nothing pruned', async () => {
    const { r, device, hub } = await ready([presence], ['1001'])
    const kernel = armed(device)
    existing(r, ['hm:int-1:gateway-sysvar-1001'])
    await device.pollFaults()
    await vi.waitFor(() => expect(kernel.count()).toBe(1))
    hub.vars = [{ ...presence, name: 'Someone home' }]
    await device.pollFaults()
    await Promise.resolve()
    const answer = device.getAccessoryChildren()
    if (!('kind' in answer) || answer.kind !== 'complete') throw new Error('expected complete')
    expect(answer.children.map((c) => c.stableIdSuffix)).toEqual(['sysvar-1001'])
    expect(kernel.count()).toBe(1)
  })

  it('two same-name variables are picked separately', async () => {
    const twin: HmSysVar = { ...presence, id: '1009', value: false }
    const { device } = await ready([presence, twin], ['1009'])
    await device.pollFaults()
    const answer = device.getAccessoryChildren()
    if (!('kind' in answer) || answer.kind !== 'complete') throw new Error('expected complete')
    expect(answer.children.map((c) => c.stableIdSuffix)).toEqual(['sysvar-1009'])
  })
})
