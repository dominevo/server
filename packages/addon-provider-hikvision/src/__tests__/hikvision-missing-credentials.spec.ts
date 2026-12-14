/**
 * planning#1244 — a camera whose password the keychain lost (the blob keeps the
 * marker) is still built with its host, never dials with an empty password, says
 * it needs credentials, and connects once the credential is saved through the
 * normal settings path.
 */
import { type DeviceContext, DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { HikvisionCamera } from '../hikvision-camera.js'

const MARKER = { $secret: 'secret://provider-hikvision/device/7/password', v: 1 }

interface Line {
  readonly message: string
  readonly deviceId: number | undefined
}

function bootCtx(lines: Line[]): DeviceContext {
  let runtime: IDeviceRuntimeState | null = null
  const record =
    () =>
    (message: string, opts?: { tags?: { deviceId?: number } }): void => {
      lines.push({ message, deviceId: opts?.tags?.deviceId })
    }
  // The kernel's DeviceContext is far wider than the camera's constructor reads: the one documented spec boundary.
  return {
    id: 7,
    stableId: 'stub:7',
    parentDeviceId: null,
    deviceMeta: {
      id: 7,
      stableId: 'stub:7',
      addonId: 'stub',
      type: DeviceType.Camera,
      name: 'Camera',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: { host: '192.0.2.10', port: 80, username: 'op', password: MARKER },
    initialRuntimeState: {},
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }) => {
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger: {
      debug: () => {},
      info: record(),
      warn: record(),
      error: () => {},
      child() {
        return this
      },
      withTags() {
        return this
      },
    },
    api: {},
  } as unknown as DeviceContext
}

describe('HikvisionCamera with a lost password (planning#1244)', () => {
  it('is built with its host, needs credentials, and never builds a client', async () => {
    const lines: Line[] = []
    const camera = new HikvisionCamera(bootCtx(lines))
    expect(camera.config.get('host')).toBe('192.0.2.10')
    expect(camera.config.get('username')).toBe('op')
    expect(camera.needsCredentials).toBe(true)
    expect(() => camera.ensureClient()).toThrow(/needs credentials/)
    await camera.onActivate()
    expect(lines.filter((l) => l.message.includes('needs credentials'))).toEqual([
      expect.objectContaining({ deviceId: 7 }),
    ])
  })

  it('saving the credential connects without a restart', async () => {
    // No network in a spec: every dial fails at once, which the camera tolerates.
    const dial = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unreachable in spec'))
    const camera = new HikvisionCamera(bootCtx([]))
    await camera.onActivate()
    await camera.applySettingsPatch({ password: 'hunter2' })
    expect(camera.needsCredentials).toBe(false)
    expect(() => camera.ensureClient()).not.toThrow()
    dial.mockRestore()
  })

  it('a host edit while the credential is still missing resolves and keeps waiting', async () => {
    const dial = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unreachable in spec'))
    const camera = new HikvisionCamera(bootCtx([]))
    await camera.onActivate()
    await expect(
      camera.applySettingsPatch({ host: '192.0.2.99', username: 'other' }),
    ).resolves.toBeUndefined()
    expect(camera.config.get('host')).toBe('192.0.2.99')
    expect(camera.needsCredentials).toBe(true)
    dial.mockRestore()
  })
})
