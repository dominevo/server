/**
 * planning#1040 — `device-status.lastSeenAt`: written through the ONE shared
 * throttle (`BaseDevice.markSeen`), at most once a minute per device, and kept
 * across `markOnline` writes. Absent means unknown, never 0 (D393).
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { BaseDevice, SEEN_WRITE_INTERVAL_MS } from '../base-device.js'
import { DeviceType } from '../device-type.js'
import type { DeviceContext } from '../device-context.js'
import type { DeviceFeature } from '../device-type.js'
import type { IDeviceRuntimeState } from '../device-runtime-state.js'
import type { CapabilityDefinition } from '../../capabilities/capability-definition.js'
import type { DeviceStatus } from '../../capabilities/device-status.cap.js'

class PlainDevice extends BaseDevice<z.ZodObject<Record<string, never>>> {
  readonly features: readonly DeviceFeature[] = []
  constructor(ctx: DeviceContext) {
    super(ctx, z.object({}), { type: DeviceType.Gateway })
  }
  status(): DeviceStatus | undefined {
    return this.runtimeState.getCapState<DeviceStatus>('device-status')
  }
}

function makeCtx(): DeviceContext {
  let runtimeStateRef: IDeviceRuntimeState | null = null
  // Test fixture boundary: only the surface BaseDevice's constructor touches.
  return {
    id: 5,
    stableId: 'plain',
    parentDeviceId: null,
    persistedConfig: {},
    persistConfig: vi.fn().mockResolvedValue(undefined),
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    eventBus: { emit: vi.fn(), subscribe: vi.fn() },
    deviceMeta: {
      id: 5,
      stableId: 'plain',
      addonId: 'test-addon',
      type: DeviceType.Gateway,
      name: 'Plain',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    bindRuntimeState: (state: IDeviceRuntimeState) => {
      runtimeStateRef = state
    },
    registerNativeCap<TCap extends CapabilityDefinition>(cap: TCap): void {
      if (cap.runtimeState && runtimeStateRef) {
        runtimeStateRef.installCapSchema(cap.name, cap.runtimeState)
      }
    },
  } as unknown as DeviceContext
}

describe('device-status lastSeenAt (planning#1040)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => vi.useRealTimers())

  it('is absent until a sighting is reported', () => {
    expect(new PlainDevice(makeCtx()).status()?.lastSeenAt).toBeUndefined()
  })

  it('records the first sighting with the time the device gave', () => {
    const device = new PlainDevice(makeCtx())
    device.markSeen(900_000)
    expect(device.status()?.lastSeenAt).toBe(900_000)
  })

  it('writes at most once a minute, however chatty the device is', () => {
    const device = new PlainDevice(makeCtx())
    device.markSeen(1_000_000)
    vi.setSystemTime(1_000_000 + SEEN_WRITE_INTERVAL_MS - 1)
    device.markSeen(1_000_000 + SEEN_WRITE_INTERVAL_MS - 1)
    expect(device.status()?.lastSeenAt).toBe(1_000_000)
    vi.setSystemTime(1_000_000 + SEEN_WRITE_INTERVAL_MS)
    device.markSeen(1_000_000 + SEEN_WRITE_INTERVAL_MS)
    expect(device.status()?.lastSeenAt).toBe(1_000_000 + SEEN_WRITE_INTERVAL_MS)
  })

  it('never moves backwards, even after the throttle window', () => {
    const device = new PlainDevice(makeCtx())
    device.markSeen(900_000)
    vi.setSystemTime(1_000_000 + SEEN_WRITE_INTERVAL_MS)
    device.markSeen(800_000)
    expect(device.status()?.lastSeenAt).toBe(900_000)
  })

  it('survives markOnline, which rewrites the rest of the slice', () => {
    const device = new PlainDevice(makeCtx())
    device.markSeen(900_000)
    device.markOnline(true)
    expect(device.status()).toMatchObject({ online: true, lastSeenAt: 900_000 })
  })

  it('ignores an unusable time (never 0, never NaN)', () => {
    const device = new PlainDevice(makeCtx())
    device.markSeen(0)
    device.markSeen(Number.NaN)
    expect(device.status()?.lastSeenAt).toBeUndefined()
  })
})
