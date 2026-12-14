/**
 * planning#1244 — a device whose required secret no longer resolves (the keychain
 * lost the value, the blob still holds the marker) must still be BUILT: every
 * other persisted value survives, the device reports it needs credentials and is
 * never online, and entering the credential clears it.
 */
import { describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { BaseDevice } from '../base-device.js'
import { DeviceType } from '../device-type.js'
import type { DeviceContext } from '../device-context.js'
import type { DeviceFeature } from '../device-type.js'
import type { IDeviceRuntimeState } from '../device-runtime-state.js'
import type { CapabilityDefinition } from '../../capabilities/capability-definition.js'
import type { DeviceStatus } from '../../capabilities/device-status.cap.js'

const cameraSchema = z.object({
  host: z.string(),
  port: z.number().int().default(80),
  username: z.string().default('admin'),
  password: z.string().meta({ secret: true }),
})

class CameraDevice extends BaseDevice<typeof cameraSchema> {
  readonly features: readonly DeviceFeature[] = []
  constructor(ctx: DeviceContext) {
    super(ctx, cameraSchema, { type: DeviceType.Camera })
  }
  status(): DeviceStatus | undefined {
    return this.runtimeState.getCapState<DeviceStatus>('device-status')
  }
}

const MARKER = { $secret: 'secret://provider-x/device/7/password', v: 1 }

function makeCtx(
  persistedConfig: Record<string, unknown>,
  persistConfig = vi.fn().mockResolvedValue(undefined),
): DeviceContext {
  let runtimeStateRef: IDeviceRuntimeState | null = null
  // Test fixture boundary: only the surface BaseDevice's constructor touches.
  return {
    id: 7,
    stableId: 'cam',
    parentDeviceId: null,
    persistedConfig,
    persistConfig,
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    eventBus: { emit: vi.fn(), subscribe: vi.fn() },
    deviceMeta: {
      id: 7,
      stableId: 'cam',
      addonId: 'test-addon',
      type: DeviceType.Camera,
      name: 'Cam',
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

describe('a device with an unresolved secret marker (planning#1244)', () => {
  const blob = { host: '10.0.0.5', port: 8080, username: 'op', password: MARKER }

  it('constructs and keeps every other persisted value', () => {
    const device = new CameraDevice(makeCtx(blob))
    expect(device.config.get('host')).toBe('10.0.0.5')
    expect(device.config.get('port')).toBe(8080)
    expect(device.config.get('username')).toBe('op')
    expect(device.config.get('password')).toBe('')
  })

  it('reports needs-credentials and is never online', () => {
    const device = new CameraDevice(makeCtx(blob))
    expect(device.needsCredentials).toBe(true)
    expect(device.missingSecrets).toEqual(['password'])
    expect(device.status()).toMatchObject({ online: false, missingSecrets: ['password'] })
    device.markOnline(true)
    expect(device.status()).toMatchObject({ online: false, missingSecrets: ['password'] })
  })

  it('does not write a placeholder over the stored marker at boot', () => {
    const persist = vi.fn().mockResolvedValue(undefined)
    new CameraDevice(makeCtx(blob, persist))
    expect(persist).not.toHaveBeenCalled()
  })

  it('recovers after setAll with the credential', async () => {
    const persist = vi.fn().mockResolvedValue(undefined)
    const device = new CameraDevice(makeCtx(blob, persist))
    await device.config.setAll({ password: 'hunter2' })
    expect(device.needsCredentials).toBe(false)
    expect(device.status()?.missingSecrets).toBeUndefined()
    expect(device.config.get('host')).toBe('10.0.0.5')
    expect(persist).toHaveBeenCalledTimes(1)
    device.markOnline(true)
    expect(device.status()?.online).toBe(true)
  })

  it('a healthy blob reports nothing missing', () => {
    const device = new CameraDevice(makeCtx({ host: 'h', password: 'x' }))
    expect(device.needsCredentials).toBe(false)
    expect(device.status()?.missingSecrets).toBeUndefined()
  })
})

const nestedSchema = z.object({
  host: z.string().default('h'),
  account: z.object({ token: z.string().meta({ secret: true }) }).default({ token: '' }),
})

class NestedDevice extends BaseDevice<typeof nestedSchema> {
  readonly features: readonly DeviceFeature[] = []
  constructor(ctx: DeviceContext) {
    super(ctx, nestedSchema, { type: DeviceType.Camera })
  }
}

describe('a lost NESTED secret is never a silent fallback (planning#1244)', () => {
  it('warns with the device id and names the nested path', () => {
    const ctx = makeCtx({ host: 'x', account: { token: MARKER } })
    new NestedDevice(ctx)
    expect(ctx.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('nested secret'),
      expect.objectContaining({
        tags: expect.objectContaining({ deviceId: 7 }),
        meta: { paths: ['account.token'] },
      }),
    )
  })
})
