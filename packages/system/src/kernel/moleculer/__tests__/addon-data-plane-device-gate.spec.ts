/**
 * planning#1282 P3a: a plane that declares `deviceGate: 'live-media'` is judged per camera by
 * the hub, so it must never be `public` (no principal to judge), and the declaration must
 * reach the hub in the published endpoint.
 */
import type { AddonDataPlaneEndpoint, IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataPlaneRegistry } from '../../../http/data-plane-registry.js'
import { createAddonDataPlaneFacility } from '../addon-data-plane-facility.js'

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

const disposers: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(disposers.splice(0).map((d) => d()))
})

function facility(published: AddonDataPlaneEndpoint[]) {
  const f = createAddonDataPlaneFacility({
    addonId: 'stream-broker',
    logger: logger(),
    sink: { set: (_id, eps) => published.splice(0, published.length, ...eps) },
  })
  disposers.push(() => f.dispose())
  return f
}

describe('deviceGate on a data plane', () => {
  it('is published with the endpoint', async () => {
    const published: AddonDataPlaneEndpoint[] = []
    await facility(published).dataPlane.serve({
      prefix: 'live',
      access: 'viewer',
      deviceGate: 'live-media',
      handler: () => {},
    })
    expect(published[0]?.deviceGate).toBe('live-media')
  })

  it('is refused together with access public, and nothing is published', async () => {
    const published: AddonDataPlaneEndpoint[] = []
    await expect(
      facility(published).dataPlane.serve({
        prefix: 'live',
        access: 'public',
        deviceGate: 'live-media',
        handler: () => {},
      }),
    ).rejects.toThrow(/deviceGate 'live-media' and access 'public'/)
    expect(published).toEqual([])
  })

  it('is published by a proxied plane as well', async () => {
    const published: AddonDataPlaneEndpoint[] = []
    await facility(published).dataPlane.proxy({
      prefix: 'live',
      access: 'viewer',
      deviceGate: 'live-media',
      deviceExtension: true,
      target: () => null,
    })
    expect(published[0]).toMatchObject({ deviceGate: 'live-media', deviceExtension: true })
  })

  it('judged on an answer, is refused together with a websocket, which has none', async () => {
    const published: AddonDataPlaneEndpoint[] = []
    await expect(
      facility(published).dataPlane.serve({
        prefix: 'media',
        access: 'viewer',
        deviceGate: 'event-media',
        websocket: true,
        upgrade: () => {},
        handler: () => {},
      }),
    ).rejects.toThrow(/judged on an HTTP answer/)
    expect(published).toEqual([])
  })

  it('is refused by the hub registry as well, so a hand-built descriptor cannot slip through', () => {
    const registry = new DataPlaneRegistry()
    const endpoint: AddonDataPlaneEndpoint = {
      prefix: 'live',
      access: 'public',
      baseUrl: 'http://127.0.0.1:1',
      secret: 's',
      deviceGate: 'live-media',
    }
    expect(() => registry.registerAddon('stream-broker', [endpoint])).toThrow(/deviceGate/)
    expect(registry.has('stream-broker')).toBe(false)
  })
})
