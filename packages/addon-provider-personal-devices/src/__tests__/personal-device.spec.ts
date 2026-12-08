import {
  DeviceType,
  type DeviceContext,
  type IDeviceRuntimeState,
  type LocationStatus,
  type NetworkLinkStatus,
  type BatteryStatus,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PersonalDevice } from '../devices/personal-device.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import type { PersonalReadingSink } from '../personal-device-registry.js'

const quiet = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

async function phone() {
  let runtime: IDeviceRuntimeState | null = null
  const stored: Record<string, unknown> = {
    installationId: 'inst-1',
    userId: 'u1',
    kind: 'phone',
    model: 'Pixel',
  }
  const ctx = {
    id: 42,
    stableId: 'personal-x',
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.PersonalDevice,
      name: 'Gianluca phone',
      location: null,
      disabled: false,
      addonId: 'provider-personal-devices',
      metadata: {},
    },
    persistedConfig: stored,
    initialRuntimeState: {},
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: vi.fn(() => []) },
    persistConfig: vi.fn(async () => {}),
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }) => {
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    unregisterNativeCap: vi.fn(),
    api: {
      deviceManager: {
        registerDevice: { mutate: vi.fn(async () => ({})) },
        setMetadata: { mutate: vi.fn(async () => {}) },
      },
    },
    logger: quiet,
  } as unknown as DeviceContext
  const device = new PersonalDevice(ctx)
  const reprobe = vi.spyOn(device, 'reprobe').mockResolvedValue(undefined)
  await device.onActivate()
  return { device, reprobe }
}

const BASE = { deviceId: 42, installationId: 'inst-1' }

afterEach(() => {
  personalDeviceRegistry.removeDevice(42)
})

describe('PersonalDevice', () => {
  it('starts with unknown slices, never a fake fix or a 0 level', async () => {
    const { device } = await phone()
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.fixAt).toBeNull()
    expect(device.runtimeState.getCapState<BatteryStatus>('battery')?.level).toBeNull()
  })

  it('writes location, battery and network from a report', async () => {
    const { device } = await phone()
    await device.applyReport(
      {
        ...BASE,
        at: 10,
        location: { latitude: 45, longitude: 9, fixAt: 100 },
        battery: { level: 55, charging: true },
        network: { type: 'wifi', ssid: 'home' },
      },
      1_000,
    )
    expect(device.runtimeState.getCapState<LocationStatus>('location')).toMatchObject({
      latitude: 45,
      fixAt: 100,
    })
    expect(device.runtimeState.getCapState<BatteryStatus>('battery')).toMatchObject({
      level: 55,
      charging: 'dc',
    })
    expect(device.runtimeState.getCapState<NetworkLinkStatus>('network-link')).toMatchObject({
      linkUp: true,
    })
    expect(device.snapshot().lastReportAt).toBe(1_000)
  })

  it('keeps the stored fix when an older one arrives, and says so', async () => {
    const { device } = await phone()
    await device.applyReport(
      { ...BASE, at: 10, location: { latitude: 45, longitude: 9, fixAt: 200 } },
      1_000,
    )
    const out = await device.applyReport(
      { ...BASE, at: 11, location: { latitude: 1, longitude: 1, fixAt: 100 } },
      2_000,
    )
    expect(out.locationIgnored).toEqual({ reason: 'stale', storedFixAt: 200, reportedFixAt: 100 })
    expect(device.runtimeState.getCapState<LocationStatus>('location')?.latitude).toBe(45)
  })

  it('creates the reading child once: reprobe on the first report that carries it only', async () => {
    const { device, reprobe } = await phone()
    expect(device.getAccessoryChildren()).toHaveLength(0)
    const first = await device.applyReport({ ...BASE, at: 10, readings: { steps: 5 } }, 1_000)
    expect(first.newReadings).toEqual(['steps'])
    expect(reprobe).toHaveBeenCalledTimes(1)
    expect(device.getAccessoryChildren().map((c) => c.stableIdSuffix)).toEqual(['steps'])
    const second = await device.applyReport({ ...BASE, at: 11, readings: { steps: 9 } }, 2_000)
    expect(second.newReadings).toEqual([])
    expect(reprobe).toHaveBeenCalledTimes(1)
    expect(device.getAccessoryChildren()).toHaveLength(1)
  })

  it('pushes a reading to its child, and warns with the device tag when the child is missing', async () => {
    const { device } = await phone()
    const write = vi.fn()
    const sink: PersonalReadingSink = { write }
    personalDeviceRegistry.addReading(42, 'steps', sink)
    await device.applyReport({ ...BASE, at: 10, readings: { steps: 5, freeStorage: 7 } }, 1_000)
    expect(write).toHaveBeenCalledWith(5, 1_000)
    expect(quiet.warn).toHaveBeenCalledWith(
      expect.stringContaining('dropped'),
      expect.objectContaining({ tags: { deviceId: 42 } }),
    )
    personalDeviceRegistry.removeReading(42, 'steps', sink)
  })
})
