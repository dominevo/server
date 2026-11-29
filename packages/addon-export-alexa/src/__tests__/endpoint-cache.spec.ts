import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { changedExportDeviceIds, EndpointBuildCache } from '../endpoint-cache.js'
import type { AlexaEndpoint } from '../endpoints/types.js'

function logger(): IScopedLogger {
  const noop = (): void => undefined
  const l = { debug: noop, info: noop, warn: noop, error: noop, withTags: () => l }
  return l as unknown as IScopedLogger
}

function endpointFor(deviceId: number, name = `cam ${deviceId}`): AlexaEndpoint {
  return {
    endpointId: `dominevo_${deviceId}`,
    manufacturerName: 'Dominevo',
    friendlyName: name,
    description: name,
    displayCategories: ['CAMERA'],
    capabilities: [],
  } as unknown as AlexaEndpoint
}

function setup(ttlMs = 1000) {
  let clock = 0
  const names = new Map<number, string>()
  const build = vi.fn(
    async (id: number): Promise<readonly AlexaEndpoint[]> => [endpointFor(id, names.get(id))],
  )
  const cache = new EndpointBuildCache({ build, ttlMs, now: () => clock, logger: logger() })
  return { cache, build, names, tick: (ms: number) => (clock += ms) }
}

describe('EndpointBuildCache', () => {
  it('builds a cold device once, then answers Discover from memory', async () => {
    const { cache, build } = setup()
    const first = await cache.forDiscovery(1)
    const second = await cache.forDiscovery(1)
    expect(build).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
  })

  it('cached answer is byte-identical to a fresh build', async () => {
    const { cache } = setup()
    const cached = await cache.forDiscovery(7)
    expect(JSON.stringify(cached)).toBe(JSON.stringify(await cache.buildFresh(7)))
  })

  it('shares one in-flight build between concurrent callers', async () => {
    const { cache, build } = setup()
    await Promise.all([cache.forDiscovery(1), cache.forDiscovery(1), cache.forDiscovery(1)])
    expect(build).toHaveBeenCalledTimes(1)
  })

  it('serves the stale answer past the ttl and revalidates in the background', async () => {
    const { cache, build, names, tick } = setup(1000)
    await cache.forDiscovery(1)
    names.set(1, 'renamed')
    tick(1500)
    const stale = await cache.forDiscovery(1)
    expect(stale[0]?.friendlyName).toBe('cam 1')
    await cache.settled()
    expect(build).toHaveBeenCalledTimes(2)
    const fresh = await cache.forDiscovery(1)
    expect(fresh[0]?.friendlyName).toBe('renamed')
  })

  it('a push-path build writes through to what Discover serves', async () => {
    const { cache, build, names } = setup()
    await cache.forDiscovery(1)
    names.set(1, 'pushed')
    await cache.buildFresh(1)
    const served = await cache.forDiscovery(1)
    expect(served[0]?.friendlyName).toBe('pushed')
    expect(build).toHaveBeenCalledTimes(2)
  })

  it('invalidate forces the next Discover to rebuild', async () => {
    const { cache, build } = setup()
    await cache.forDiscovery(1)
    cache.invalidate()
    await cache.forDiscovery(1)
    expect(build).toHaveBeenCalledTimes(2)
  })

  it('never caches an empty build or a failure', async () => {
    const build = vi
      .fn<(id: number) => Promise<readonly AlexaEndpoint[]>>()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue([endpointFor(1)])
    const cache = new EndpointBuildCache({ build, ttlMs: 1000, now: () => 0, logger: logger() })
    expect(await cache.forDiscovery(1)).toEqual([])
    await expect(cache.forDiscovery(1)).rejects.toThrow('boom')
    expect(await cache.forDiscovery(1)).toHaveLength(1)
    expect(build).toHaveBeenCalledTimes(3)
  })

  it('a failed background revalidation keeps the last good answer', async () => {
    const { cache, build, tick } = setup(1000)
    await cache.forDiscovery(1)
    build.mockRejectedValueOnce(new Error('down'))
    tick(2000)
    expect(await cache.forDiscovery(1)).toHaveLength(1)
    await cache.settled()
    expect(await cache.forDiscovery(1)).toHaveLength(1)
  })

  it('exposing device B keeps A warm; unexposing B drops only B', async () => {
    const { cache, build } = setup()
    const entry = (deviceId: number) => ({ deviceId, exposedAt: 1 })
    await cache.forDiscovery(1)
    cache.invalidateDevices(changedExportDeviceIds([entry(1)], [entry(1), entry(2)]))
    await cache.forDiscovery(1)
    expect(build).toHaveBeenCalledTimes(1)
    await cache.forDiscovery(2)
    cache.invalidateDevices(changedExportDeviceIds([entry(1), entry(2)], [entry(1)]))
    await cache.forDiscovery(1)
    expect(build).toHaveBeenCalledTimes(2)
    await cache.forDiscovery(2)
    expect(build).toHaveBeenCalledTimes(3)
  })

  it('a renamed or re-set entry is reported as changed', () => {
    const a = { deviceId: 1, exposedAt: 1 }
    expect(
      changedExportDeviceIds([a], [{ ...a, settings: { friendlyName: 'x' } as never }]),
    ).toEqual([1])
    expect(changedExportDeviceIds([a], [a])).toEqual([])
  })
})
