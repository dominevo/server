/**
 * planning#252: the firmware Update child reported `0.0.0` as a version, called
 * every non-idle state "installing", never followed a moving update, and
 * installed without asking whether the CCU could take it.
 */
import {
  type DeviceContext,
  DeviceType,
  type IDeviceRuntimeState,
  type IScopedLogger,
} from '@dominevo/types'
import type { DeviceUpdatedEvent, HmDevice, HmInterfaceInfo, Homematic } from 'nodehomematic'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HmUpdateDevice } from '../devices/hm-update-device.js'
import {
  clearTriggeredFirmwareInstalls,
  assertFirmwareInstallAllowed,
  FIRMWARE_POLL_INTERVAL_MS,
  FIRMWARE_POLL_MAX_MS,
  FirmwareInstallRefusedError,
} from '../devices/hm-firmware.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { hmDevice } from './hm-test-fixtures.js'

const INTEGRATION_ID = 'hm_001'
const ADDRESS = '0001D3C99AB001'
const OTHER_ADDRESS = '0001D3C99AB002'
const OTHER_INTEGRATION_ID = 'hm_002'
const DEVICE_ID = 77

interface FwSeed {
  readonly address?: string
  readonly firmware?: string
  readonly availableFirmware?: string
  readonly state?: string
}

function fwDevice(seed: FwSeed): HmDevice {
  return hmDevice({
    address: seed.address ?? ADDRESS,
    type: 'HmIP-SMI',
    channels: [],
    firmware: seed.firmware ?? '1.8.8',
    availableFirmware: seed.availableFirmware,
    updatable: true,
    firmwareUpdateState: seed.state,
  })
}

function iface(dutyCycle: number | null): HmInterfaceInfo {
  return {
    name: 'HmIP-RF',
    port: 2010,
    info: null,
    connected: true,
    dutyCycle,
    firmware: null,
    type: null,
    gateways: [],
  }
}

interface Rig {
  readonly device: HmUpdateDevice
  readonly installs: string[]
  readonly logs: { message: string; extras: unknown }[]
  readonly setDevices: (devices: readonly HmDevice[]) => void
  readonly setInterfaces: (read: () => Promise<HmInterfaceInfo[]>) => void
  readonly slice: () => unknown
  readonly installUpdate: () => Promise<void>
  readonly emitUpdated: (address: string, snapshot: HmDevice) => void
  readonly subscribers: () => number
  readonly fireFacadeEvent: (name: 'ready' | 'connection') => void
}

/** Every `installFirmware` the facades received in this test, in order. */
const installs: string[] = []

interface BuildOptions {
  readonly address?: string
  readonly integrationId?: string
}

function build(
  devices: readonly HmDevice[],
  interfaces: () => Promise<HmInterfaceInfo[]>,
  options: BuildOptions = {},
): Rig {
  const address = options.address ?? ADDRESS
  const integrationId = options.integrationId ?? INTEGRATION_ID
  let current = devices
  let readInterfaces = interfaces
  const updatedHandlers = new Set<(event: DeviceUpdatedEvent) => void>()
  const plainHandlers = new Set<{ name: string; run: () => void }>()
  const facade = {
    on: (name: string, handler: (event: DeviceUpdatedEvent) => void) => {
      if (name === 'ready' || name === 'connection') {
        plainHandlers.add({
          name,
          run: () => handler({ device: '', snapshot: devices[0]!, replaced: true }),
        })
        return () => undefined
      }
      if (name !== 'deviceUpdated') return () => undefined
      updatedHandlers.add(handler)
      return () => {
        updatedHandlers.delete(handler)
      }
    },
    devices: () => [...current],
    listInterfaces: () => readInterfaces(),
    installFirmware: async (address: string) => {
      installs.push(address)
    },
  }
  homematicFacades.set(integrationId, facade as unknown as Homematic)
  const logs: { message: string; extras: unknown }[] = []
  const record = (message: string, extras?: unknown) => {
    logs.push({ message, extras })
  }
  const logger = {
    debug: record,
    info: record,
    warn: record,
    error: record,
    child: () => logger,
    withTags: () => logger,
  }
  let rs: IDeviceRuntimeState | null = null
  let native: { installUpdate: () => Promise<void> } | null = null
  const ctx = {
    id: DEVICE_ID,
    stableId: `hm:${integrationId}:${address}-update`,
    parentDeviceId: 5597,
    deviceMeta: {
      id: DEVICE_ID,
      stableId: 'x',
      addonId: 'provider-homematic',
      type: DeviceType.Update,
      name: 'update',
      location: null,
      disabled: false,
      parentDeviceId: 5597,
      metadata: null,
    },
    persistedConfig: { address, integrationId },
    initialRuntimeState: {},
    eventBus: {
      emit: () => {},
      subscribe: () => () => {},
      getRecent: () => [],
    },
    persistConfig: async () => {},
    bindRuntimeState: (r: IDeviceRuntimeState) => {
      rs = r
    },
    registerNativeCap: (
      cap: { name: string; runtimeState?: unknown },
      provider: { installUpdate: () => Promise<void> },
    ) => {
      native = provider
      if (cap.runtimeState && rs) {
        rs.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger,
    api: {},
  } as unknown as DeviceContext
  const device = new HmUpdateDevice(ctx)
  return {
    device,
    installs,
    logs,
    setDevices: (next) => {
      current = next
    },
    setInterfaces: (read) => {
      readInterfaces = read
    },
    slice: () => {
      if (rs === null) throw new Error('runtime state not bound')
      return rs.getCapState('update')
    },
    emitUpdated: (address, snapshot) => {
      for (const handler of [...updatedHandlers]) {
        handler({ device: address, snapshot, replaced: true })
      }
    },
    subscribers: () => updatedHandlers.size,
    fireFacadeEvent: (name) => {
      for (const h of plainHandlers) if (h.name === name) h.run()
    },
    installUpdate: async () => {
      if (native === null) throw new Error('update cap not registered')
      await native.installUpdate()
    },
  }
}

const quiet = async () => [iface(10)]

beforeEach(() => {
  installs.length = 0
  clearTriggeredFirmwareInstalls()
})

afterEach(() => {
  vi.useRealTimers()
  homematicFacades.clear()
})

describe('HmUpdateDevice status', () => {
  it('maps 0.0.0 (no firmware file) to unknown', () => {
    const rig = build([fwDevice({ availableFirmware: '0.0.0', state: 'UP_TO_DATE' })], quiet)
    expect(rig.slice()).toMatchObject({
      availableVersion: null,
      currentVersion: '1.8.8',
    })
  })

  it.each([
    ['NEW_FIRMWARE_AVAILABLE', false],
    ['READY_FOR_UPDATE', false],
    ['DELIVER_FIRMWARE_IMAGE', false],
    ['PERFORMING_UPDATE', true],
    ['UP_TO_DATE', false],
    ['IDLE', false],
    ['UNKNOWN', false],
    ['', false],
  ])('state %s: inProgress %s, state kept verbatim', (state, inProgress) => {
    const rig = build([fwDevice({ availableFirmware: '1.9.0', state })], quiet)
    expect(rig.slice()).toMatchObject({ state, inProgress })
  })
})

describe('HmUpdateDevice poll', () => {
  it('follows DELIVER_FIRMWARE_IMAGE until a terminal state, then stops', () => {
    vi.useFakeTimers()
    const rig = build(
      [
        fwDevice({
          availableFirmware: '1.9.0',
          state: 'DELIVER_FIRMWARE_IMAGE',
        }),
      ],
      quiet,
    )
    rig.setDevices([fwDevice({ availableFirmware: '1.9.0', state: 'PERFORMING_UPDATE' })])
    vi.advanceTimersByTime(FIRMWARE_POLL_INTERVAL_MS)
    expect(rig.slice()).toMatchObject({
      state: 'PERFORMING_UPDATE',
      inProgress: true,
    })
    rig.setDevices([
      fwDevice({
        firmware: '1.9.0',
        availableFirmware: '1.9.0',
        state: 'UP_TO_DATE',
      }),
    ])
    vi.advanceTimersByTime(FIRMWARE_POLL_INTERVAL_MS)
    expect(rig.slice()).toMatchObject({
      state: 'UP_TO_DATE',
      currentVersion: '1.9.0',
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not poll a settled device', () => {
    vi.useFakeTimers()
    build(
      [
        fwDevice({
          availableFirmware: '1.9.0',
          state: 'NEW_FIRMWARE_AVAILABLE',
        }),
      ],
      quiet,
    )
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops after the maximum duration', () => {
    vi.useFakeTimers()
    build([fwDevice({ availableFirmware: '1.9.0', state: 'PERFORMING_UPDATE' })], quiet)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(FIRMWARE_POLL_MAX_MS + FIRMWARE_POLL_INTERVAL_MS)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops on dispose', async () => {
    vi.useFakeTimers()
    const rig = build([fwDevice({ availableFirmware: '1.9.0', state: 'PERFORMING_UPDATE' })], quiet)
    await rig.device.removeDevice()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a failed read changes nothing and tags the line', () => {
    vi.useFakeTimers()
    const rig = build([fwDevice({ availableFirmware: '1.9.0', state: 'PERFORMING_UPDATE' })], quiet)
    rig.setDevices([])
    vi.advanceTimersByTime(FIRMWARE_POLL_INTERVAL_MS)
    expect(rig.slice()).toMatchObject({
      state: 'PERFORMING_UPDATE',
      inProgress: true,
    })
    const tagged = rig.logs.filter((l) => JSON.stringify(l.extras).includes('deviceId'))
    expect(tagged.length).toBe(rig.logs.length)
  })
})

describe('HmUpdateDevice install guard', () => {
  const installable = (): HmDevice[] => [
    fwDevice({ availableFirmware: '1.9.0', state: 'NEW_FIRMWARE_AVAILABLE' }),
  ]

  it('installs when the CCU is quiet', async () => {
    const rig = build(installable(), quiet)
    await rig.installUpdate()
    expect(rig.installs).toEqual([ADDRESS])
  })

  it('refuses when another device on the CCU is installing', async () => {
    const rig = build(
      [
        ...installable(),
        fwDevice({
          address: OTHER_ADDRESS,
          availableFirmware: '1.9.0',
          state: 'PERFORMING_UPDATE',
        }),
      ],
      quiet,
    )
    await expect(rig.installUpdate()).rejects.toMatchObject({
      name: 'FirmwareInstallRefusedError',
      reason: 'install-in-progress',
    })
    expect(rig.installs).toEqual([])
  })

  it('refuses when the duty cycle is at the limit', async () => {
    const rig = build(installable(), async () => [iface(80)])
    const failure = await rig.installUpdate().catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(FirmwareInstallRefusedError)
    expect(failure).toMatchObject({ reason: 'duty-cycle-high' })
    expect(rig.installs).toEqual([])
  })

  it('allows and logs when the duty cycle is unknown', async () => {
    const rig = build(installable(), async () => [iface(null)])
    await rig.installUpdate()
    expect(rig.installs).toEqual([ADDRESS])
    expect(rig.logs.some((l) => l.message.includes('no duty cycle'))).toBe(true)
  })

  it('allows and logs when the duty cycle cannot be read', async () => {
    const rig = build(installable(), async () => {
      throw new Error('ccu down')
    })
    await rig.installUpdate()
    expect(rig.installs).toEqual([ADDRESS])
    expect(rig.logs.some((l) => l.message.includes('unreadable'))).toBe(true)
  })
})

describe('HmUpdateDevice deviceUpdated', () => {
  it('reseeds the slice from the snapshot of its own address', () => {
    const rig = build([fwDevice({ availableFirmware: '0.0.0', state: 'UP_TO_DATE' })], quiet)
    rig.emitUpdated(
      ADDRESS,
      fwDevice({ availableFirmware: '1.9.0', state: 'NEW_FIRMWARE_AVAILABLE' }),
    )
    expect(rig.slice()).toMatchObject({
      availableVersion: '1.9.0',
      state: 'NEW_FIRMWARE_AVAILABLE',
    })
  })

  it('ignores another address', () => {
    const rig = build([fwDevice({ availableFirmware: '0.0.0', state: 'UP_TO_DATE' })], quiet)
    rig.emitUpdated(
      OTHER_ADDRESS,
      fwDevice({
        address: OTHER_ADDRESS,
        availableFirmware: '1.9.0',
        state: 'PERFORMING_UPDATE',
      }),
    )
    expect(rig.slice()).toMatchObject({
      availableVersion: null,
      state: 'UP_TO_DATE',
    })
  })

  it('unsubscribes on dispose', async () => {
    const rig = build([fwDevice({ availableFirmware: '0.0.0', state: 'UP_TO_DATE' })], quiet)
    expect(rig.subscribers()).toBe(1)
    await rig.device.removeDevice()
    expect(rig.subscribers()).toBe(0)
  })
})

describe('HmUpdateDevice triggered installs (per CCU)', () => {
  const settledPair = (): HmDevice[] => [
    fwDevice({ availableFirmware: '1.9.0', state: 'NEW_FIRMWARE_AVAILABLE' }),
    fwDevice({
      address: OTHER_ADDRESS,
      availableFirmware: '1.9.0',
      state: 'NEW_FIRMWARE_AVAILABLE',
    }),
  ]

  it('blocks a second device of the same CCU right after the first was triggered', async () => {
    const a = build(settledPair(), quiet)
    const b = build(settledPair(), quiet, { address: OTHER_ADDRESS })
    await a.installUpdate()
    await expect(b.installUpdate()).rejects.toMatchObject({
      reason: 'install-in-progress',
    })
    expect(installs).toEqual([ADDRESS])
  })

  it('does not block a device of another CCU', async () => {
    const a = build(settledPair(), quiet)
    await a.installUpdate()
    const b = build(settledPair(), quiet, {
      address: OTHER_ADDRESS,
      integrationId: OTHER_INTEGRATION_ID,
    })
    await b.installUpdate()
    expect(installs).toEqual([ADDRESS, OTHER_ADDRESS])
  })

  it('frees the CCU when the first device settles', async () => {
    const a = build(settledPair(), quiet)
    const b = build(settledPair(), quiet, { address: OTHER_ADDRESS })
    await a.installUpdate()
    a.emitUpdated(ADDRESS, fwDevice({ availableFirmware: '1.9.0', state: 'PERFORMING_UPDATE' }))
    a.emitUpdated(
      ADDRESS,
      fwDevice({
        firmware: '1.9.0',
        availableFirmware: '1.9.0',
        state: 'UP_TO_DATE',
      }),
    )
    await b.installUpdate()
    expect(installs).toEqual([ADDRESS, OTHER_ADDRESS])
  })

  it('frees the CCU when the installing device descriptor vanishes (seed path)', async () => {
    const b = build(settledPair(), quiet, { address: OTHER_ADDRESS })
    const a = build(settledPair(), quiet)
    await a.installUpdate()
    a.setDevices([])
    a.fireFacadeEvent('connection')
    await b.installUpdate()
    expect(installs).toEqual([ADDRESS, OTHER_ADDRESS])
  })

  it('frees the CCU when the installing device descriptor vanishes (poll refresh path)', async () => {
    vi.useFakeTimers()
    const b = build(settledPair(), quiet, { address: OTHER_ADDRESS })
    const a = build(settledPair(), quiet)
    await a.installUpdate()
    a.emitUpdated(ADDRESS, fwDevice({ availableFirmware: '1.9.0', state: 'PERFORMING_UPDATE' }))
    expect(vi.getTimerCount()).toBe(1)
    a.setDevices([])
    await vi.advanceTimersByTimeAsync(15_000)
    await b.installUpdate()
    expect(installs).toEqual([ADDRESS, OTHER_ADDRESS])
  })

  it('frees the CCU when the first device is disposed', async () => {
    const a = build(settledPair(), quiet)
    const b = build(settledPair(), quiet, { address: OTHER_ADDRESS })
    await a.installUpdate()
    await a.device.removeDevice()
    await b.installUpdate()
    expect(installs).toEqual([ADDRESS, OTHER_ADDRESS])
  })

  it('does not free the CCU on a read that shows the install has not started moving', async () => {
    const a = build(settledPair(), quiet)
    const b = build(settledPair(), quiet, { address: OTHER_ADDRESS })
    await a.installUpdate()
    a.emitUpdated(
      ADDRESS,
      fwDevice({ availableFirmware: '1.9.0', state: 'NEW_FIRMWARE_AVAILABLE' }),
    )
    await expect(b.installUpdate()).rejects.toMatchObject({
      reason: 'install-in-progress',
    })
  })

  it('expires an install that never moved after the maximum duration', async () => {
    vi.useFakeTimers()
    const a = build(settledPair(), quiet)
    const b = build(settledPair(), quiet, { address: OTHER_ADDRESS })
    await a.installUpdate()
    await expect(b.installUpdate()).rejects.toMatchObject({
      reason: 'install-in-progress',
    })
    vi.setSystemTime(Date.now() + FIRMWARE_POLL_MAX_MS + 1)
    await b.installUpdate()
    expect(installs).toEqual([ADDRESS, OTHER_ADDRESS])
  })

  it('refuses a device with no integration instead of sharing a key', async () => {
    const logger = { warn: vi.fn(), info: vi.fn() }
    await expect(
      assertFirmwareInstallAllowed({
        facade: { devices: () => [], listInterfaces: async () => [] },
        integrationId: undefined,
        address: ADDRESS,
        deviceId: DEVICE_ID,
        logger: logger as unknown as IScopedLogger,
        now: 0,
      }),
    ).rejects.toMatchObject({ reason: 'no-integration' })
  })
})

describe('HmUpdateDevice reseed without a descriptor', () => {
  it('keeps the last known slice when the descriptor is gone, and stops the poll', () => {
    vi.useFakeTimers()
    const rig = build([fwDevice({ availableFirmware: '1.9.0', state: 'PERFORMING_UPDATE' })], quiet)
    expect(vi.getTimerCount()).toBe(1)
    rig.setDevices([])
    rig.fireFacadeEvent('connection')
    expect(rig.slice()).toMatchObject({
      state: 'PERFORMING_UPDATE',
      inProgress: true,
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('writes the cold status only when there is no slice yet', () => {
    const rig = build([], quiet)
    expect(rig.slice()).toMatchObject({ state: null, updateAvailable: false })
  })
})
