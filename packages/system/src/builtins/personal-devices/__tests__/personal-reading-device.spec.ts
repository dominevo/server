import {
  DeviceType,
  type DeviceContext,
  type IDeviceRuntimeState,
  type NumericSensorStatus,
  type EnumSensorStatus,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { PersonalReadingDevice } from '../devices/personal-reading-device.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'

const quiet = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

async function child(reading: string, parentDeviceId: number) {
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: 90,
    stableId: `personal-x:${reading}`,
    parentDeviceId,
    deviceMeta: {
      type: DeviceType.Sensor,
      name: 'reading',
      location: null,
      disabled: false,
      addonId: 'provider-personal-devices',
      metadata: {},
    },
    persistedConfig: { reading },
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
  const device = new PersonalReadingDevice(ctx)
  await device.onActivate()
  return device
}

describe('PersonalReadingDevice', () => {
  it('registers itself under its parent and writes a number into the numeric slice', async () => {
    const device = await child('steps', 7)
    const sink = personalDeviceRegistry.reading(7, 'steps')
    expect(sink).not.toBeNull()
    sink?.write(1234, 5_000)
    expect(device.runtimeState.getCapState<NumericSensorStatus>('numeric-sensor')).toMatchObject({
      value: 1234,
      lastFetchedAt: 5_000,
    })
    await device.removeDevice()
    expect(personalDeviceRegistry.reading(7, 'steps')).toBeNull()
  })

  it('writes the app state into the enum slice and refuses a value of the wrong shape', async () => {
    const device = await child('appState', 8)
    personalDeviceRegistry.reading(8, 'appState')?.write('background', 6_000)
    expect(device.runtimeState.getCapState<EnumSensorStatus>('enum-sensor')).toMatchObject({
      value: 'background',
    })
    personalDeviceRegistry.reading(8, 'appState')?.write(3, 7_000)
    expect(device.runtimeState.getCapState<EnumSensorStatus>('enum-sensor')?.value).toBe(
      'background',
    )
    await device.removeDevice()
  })
})
