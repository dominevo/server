import { DeviceType } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { ReolinkProviderAddon } from '../addon.js'
import { ReolinkLensContainer } from '../lens-container.js'
import { ReolinkCamera } from '../reolink-camera.js'

const proto = ReolinkProviderAddon.prototype

describe('a multi-lens channel behind a hub is adopted as a container', () => {
  function subject() {
    const create = vi.fn(
      async (
        _stable: string,
        _cls: unknown,
        _cfg: unknown,
        _p: unknown,
        meta: { name: string },
      ) => ({
        id: 100,
        meta,
      }),
    )
    const getChildren = vi.fn(async () => [{ id: 101 }, { id: 102 }])
    const info = vi.fn()
    return {
      create,
      info,
      self: {
        ctx: { kernel: { devices: { create, getChildren } }, logger: { info } },
      },
    }
  }
  const input = {
    stableId: 'int-1-cam-UID9',
    integrationId: 'int-1',
    channel: { channel: 3, uid: 'UID9', isMultifocal: true },
    connection: { host: '192.0.2.9', port: 9000, username: 'admin', transport: 'tcp' },
    name: 'Garden',
    deviceCache: undefined,
  }

  it('creates a container with one camera per lens and returns every id', async () => {
    const { self, create } = subject()
    const out = await proto['adoptLensContainer'].call(self as never, input as never)
    expect(create).toHaveBeenCalledOnce()
    const [stable, cls, cfg, , meta] = create.mock.calls[0] ?? []
    expect(stable).toBe('int-1-cam-UID9')
    expect(cls).toBe(ReolinkLensContainer)
    expect(meta).toMatchObject({ type: DeviceType.Container, integrationId: 'int-1' })
    expect((cfg as { lenses: unknown[] }).lenses).toHaveLength(2)
    expect(JSON.stringify((cfg as { lenses: unknown[] }).lenses)).not.toContain('password')
    expect(out).toEqual({ deviceId: 100, accessoryDeviceIds: [101, 102] })
  })

  it('records the default layout, tagged with the container id', async () => {
    const { self, info } = subject()
    await proto['adoptLensContainer'].call(self as never, input as never)
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('default layout applied'),
      expect.objectContaining({ tags: { deviceId: 100 } }),
    )
  })
})

describe('releasing a lens behind a hub removes the whole group', () => {
  function registry() {
    const lens = (id: number, stableId: string) =>
      Object.assign(Object.create(ReolinkCamera.prototype) as ReolinkCamera, {
        id,
        stableId,
        config: { get: (k: string) => (k === 'lensGroup' ? 'g' : undefined) },
      })
    const container = Object.assign(Object.create(ReolinkLensContainer.prototype), {
      id: 1,
      stableId: 'g',
    })
    const live = [container, lens(2, 'g-wide'), lens(3, 'g-tele')]
    const remove = vi.fn(async (id: number) => {
      const i = live.findIndex((d) => d.id === id)
      if (i >= 0) live.splice(i, 1)
    })
    return {
      remove,
      self: {
        addonId: 'provider-reolink',
        ctx: {
          logger: { info: vi.fn() },
          kernel: {
            devices: { remove },
            deviceRegistry: { getAllForAddon: () => live },
          },
        },
      },
    }
  }

  it('releasing one lens removes the other lens and the container', async () => {
    const { self, remove } = registry()
    await proto['releaseDevice'].call(self as never, 3)
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual([1, 2, 3])
  })
})
