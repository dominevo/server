import { DeviceType } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { adoptLensContainer, type LensKernelDevices, releaseLensDevice } from '../lens-adoption.js'
import { ReolinkLensContainer } from '../lens-container.js'
import { ReolinkCamera } from '../reolink-camera.js'

type CreateArgs = Parameters<LensKernelDevices['create']>

describe('a multi-lens channel behind a hub is adopted as a container', () => {
  function kernel() {
    const created: CreateArgs[] = []
    const devices: LensKernelDevices = {
      create: async (...args) => {
        created.push(args)
        return { id: 100 }
      },
      getChildren: async () => [{ id: 101 }, { id: 102 }],
      remove: async () => undefined,
    }
    return { created, devices, info: vi.fn() }
  }
  const input = {
    stableId: 'int-1-cam-UID9',
    integrationId: 'int-1',
    channel: { channel: 3, uid: 'UID9' },
    connection: { host: '192.0.2.9', port: 9000, username: 'admin', transport: 'tcp' as const },
    name: 'Garden',
    deviceCache: undefined,
  }

  it('creates a container with one camera per lens and returns every id', async () => {
    const { created, devices, info } = kernel()
    const out = await adoptLensContainer({ devices, logger: { info } }, input)
    expect(created).toHaveLength(1)
    const [stable, cls, cfg, , meta] = created[0] ?? []
    expect(stable).toBe('int-1-cam-UID9')
    expect(cls).toBe(ReolinkLensContainer)
    expect(meta).toMatchObject({ type: DeviceType.Container, integrationId: 'int-1' })
    expect(cfg?.lenses).toHaveLength(2)
    expect(JSON.stringify(cfg?.lenses)).not.toContain('password')
    expect(out).toEqual({ deviceId: 100, accessoryDeviceIds: [101, 102] })
  })

  it('records the default layout, tagged with the container id', async () => {
    const { devices, info } = kernel()
    await adoptLensContainer({ devices, logger: { info } }, input)
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('default layout applied'),
      expect.objectContaining({ tags: { deviceId: 100 } }),
    )
  })
})

describe('releasing a lens removes its whole group and only that group', () => {
  function container(id: number, stableId: string): ReolinkLensContainer {
    const d = Object.create(ReolinkLensContainer.prototype)
    Object.defineProperties(d, { id: { value: id }, stableId: { value: stableId } })
    return d
  }
  function lens(id: number, stableId: string, group: string): ReolinkCamera {
    const d = Object.create(ReolinkCamera.prototype)
    Object.defineProperties(d, {
      id: { value: id },
      stableId: { value: stableId },
      config: { value: { get: (k: string) => (k === 'lensGroup' ? group : undefined) } },
    })
    return d
  }
  function world() {
    const live: unknown[] = [
      container(1, 'g'),
      lens(2, 'g-wide', 'g'),
      lens(3, 'g-tele', 'g'),
      // A concurrent group whose lenses are not up yet.
      container(50, 'other'),
    ]
    const removed: number[] = []
    return {
      removed,
      deps: {
        devices: {
          remove: async (id: number) => {
            removed.push(id)
            const i = live.findIndex((d) =>
              d instanceof ReolinkCamera || d instanceof ReolinkLensContainer ? d.id === id : false,
            )
            if (i >= 0) live.splice(i, 1)
          },
        },
        registry: { getAllForAddon: () => live },
        addonId: 'provider-reolink',
        logger: { info: vi.fn() },
      },
    }
  }

  it('releasing one lens removes the other lens and the container', async () => {
    const { deps, removed } = world()
    await releaseLensDevice(deps, 3)
    expect(removed.sort((a, b) => a - b)).toEqual([1, 2, 3])
  })

  it('a concurrent group container with no lens yet survives', async () => {
    const { deps, removed } = world()
    await releaseLensDevice(deps, 2)
    expect(removed).not.toContain(50)
  })
})
