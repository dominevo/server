/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- AddonContext stub crosses typed boundaries. */
/**
 * A hostname change rewrites the tunnel ingress; the name must also resolve to the tunnel, so the
 * start path ensures its DNS record (create, or repair a record that points elsewhere).
 */
import type { IScopedLogger } from '@dominevo/types'
import { makeInMemoryRecords } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../ensure-cloudflared.js', () => ({
  ensureCloudflared: vi.fn(async (): Promise<string> => {
    throw new Error('no cloudflared in a spec')
  }),
}))

interface FakeRecord {
  id: string
  name: string
  content: string
  type: string
}

const world = vi.hoisted(() => ({
  existing: null as FakeRecord | null,
  createError: null as Error | null,
  calls: [] as string[],
  created: [] as unknown[],
  updated: [] as unknown[],
  ingress: [] as unknown[],
}))

vi.mock('../cloudflare-api.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../cloudflare-api.js')>()
  class FakeApi {
    async putTunnelConfiguration(_a: string, _t: string, ingress: unknown): Promise<void> {
      world.calls.push('ingress')
      world.ingress.push(ingress)
    }
    async createDnsRecord(_z: string, record: unknown): Promise<FakeRecord> {
      world.calls.push('create')
      world.created.push(record)
      if (world.createError) throw world.createError
      if (world.existing) throw new Error('Record already exists (81053)')
      return { id: 'new-rec', name: 'x', content: 'x', type: 'CNAME' }
    }
    async findDnsRecord(): Promise<FakeRecord | null> {
      world.calls.push('find')
      return world.existing
    }
    async updateDnsRecord(_z: string, id: string, patch: unknown): Promise<FakeRecord> {
      world.calls.push('update')
      world.updated.push({ id, patch })
      return { id, name: 'x', content: 'x', type: 'CNAME' }
    }
  }
  return { ...original, CloudflareApi: FakeApi }
})

import { CloudflareTunnelAddon } from '../cloudflare-tunnel.addon.js'
import { stubAddonContext } from './addon-context-stub.js'
import { cloudflareTunnelsKind } from '../tunnel-record-kinds.js'

class Probe extends CloudflareTunnelAddon {
  async syncWith(hostname: string, zoneId: string): Promise<void> {
    this.settings = {
      ...this.settings,
      mode: 'custom',
      customApiToken: 'tok',
      customAccountId: 'acc',
      customTunnelId: 'tun-1',
      customZoneId: zoneId,
      customZoneName: 'example.com',
      customHostname: hostname,
    }
    await this.syncCustomIngress()
  }
}

function logger() {
  const l = {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(),
    withTags: vi.fn(),
  }
  l.child.mockReturnValue(l)
  l.withTags.mockReturnValue(l)
  return l
}

describe('syncCustomIngress ensures the DNS record of the hostname it puts in the ingress', () => {
  let addon: Probe
  let log: ReturnType<typeof logger>

  beforeEach(async () => {
    world.existing = null
    world.createError = null
    world.calls.length = 0
    world.created.length = 0
    world.updated.length = 0
    world.ingress.length = 0
    log = logger()
    const mem = makeInMemoryRecords('cloudflare-tunnel')
    await mem.records.declare({ tunnels: cloudflareTunnelsKind })
    const ctx = stubAddonContext({
      id: 'cloudflare-tunnel',
      logger: log satisfies IScopedLogger as IScopedLogger,
      records: mem.records,
      dataDir: '/tmp/cloudflare-tunnel-dns-spec',
      settings: {
        readAddonStore: vi.fn(async () => ({})),
        readAddonStoreResult: vi.fn(async () => ({
          kind: 'value' as const,
          value: {},
        })),
        writeAddonStore: vi.fn(async () => undefined),
      },
      eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
      kernel: { localNodeId: 'hub' },
      api: {
        localNetwork: {
          getPreferred: { query: vi.fn(async () => ({ address: '192.168.1.9' })) },
        },
        migrations: {
          declareOwner: {
            mutate: vi.fn(async () => ({
              bootId: 'b',
              snapshot: 'none',
              steps: [],
            })),
          },
          startMigration: { mutate: vi.fn() },
          finishMigration: { mutate: vi.fn() },
        },
      },
    })
    addon = new Probe()
    await addon.initialize(ctx)
  })
  afterEach(async () => {
    await addon.shutdown()
  })

  it('forwards to the hub on loopback, whatever address the LAN interface has', async () => {
    await addon.syncWith('new.example.com', 'zone-1')
    expect(world.ingress[0]).toMatchObject([
      { service: expect.stringMatching(/^https:\/\/127\.0\.0\.1:\d+$/) },
      { service: 'http_status:404' },
    ])
  })

  it('creates a proxied CNAME to the current tunnel when the new hostname has no record', async () => {
    await addon.syncWith('new.example.com', 'zone-1')
    expect(world.created).toEqual([
      {
        type: 'CNAME',
        name: 'new.example.com',
        content: 'tun-1.cfargotunnel.com',
        proxied: true,
      },
    ])
    expect(world.updated).toEqual([])
  })

  it('completes a bare label with the zone name, in the ingress and in DNS', async () => {
    await addon.syncWith('new', 'zone-1')
    expect(world.created).toMatchObject([{ name: 'new.example.com' }])
    expect(JSON.stringify(world.ingress)).toContain('new.example.com')
  })

  it('rewrites an existing A record to the tunnel CNAME', async () => {
    world.existing = {
      id: 'rec-a',
      name: 'new.example.com',
      content: '203.0.113.9',
      type: 'A',
    }
    await addon.syncWith('new.example.com', 'zone-1')
    expect(world.updated).toEqual([
      {
        id: 'rec-a',
        patch: {
          type: 'CNAME',
          content: 'tun-1.cfargotunnel.com',
          proxied: true,
        },
      },
    ])
  })

  it('leaves a record that already points at this tunnel untouched', async () => {
    world.existing = {
      id: 'rec-ok',
      name: 'new.example.com',
      content: 'tun-1.cfargotunnel.com',
      type: 'CNAME',
    }
    await addon.syncWith('new.example.com', 'zone-1')
    expect(world.updated).toEqual([])
  })

  it('logs a DNS API failure with its error and still syncs the ingress', async () => {
    world.createError = new Error('403 forbidden')
    await expect(addon.syncWith('new.example.com', 'zone-1')).resolves.toBeUndefined()
    expect(world.calls).toContain('ingress')
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('DNS record not ensured'),
      expect.objectContaining({
        meta: expect.objectContaining({ error: '403 forbidden' }),
      }),
    )
  })

  it('warns, and does not touch DNS, when the settings carry no zone id', async () => {
    await addon.syncWith('new.example.com', '')
    expect(world.calls).toEqual(['ingress'])
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('no zone id'), expect.anything())
  })
})
