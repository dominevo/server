import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeInMemoryRecords, type RouteInput } from '@dominevo/types'
import type { EgressLogger } from '../../egress/egress-logger.js'
import { EgressRoutesService, type EgressPeers } from '../../egress/egress-routes.service.js'
import { RouteStore, egressRecordKinds } from '../../egress/route-store.js'

const KEY = `${'A'.repeat(43)}=`
const SECRET = `${'B'.repeat(43)}=`
const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

const wg = {
  address: '10.5.0.2/32',
  publicKey: KEY,
  endpoint: '198.51.100.7:51820',
  dns: '1.1.1.1',
  mtu: 1280,
}

function homeRoute(name: string, nodeId: string, id?: string): RouteInput {
  return {
    ...(id === undefined ? {} : { id }),
    name,
    nodeId,
    kind: 'home',
    config: {},
  }
}

let dir: string
let services: EgressRoutesService[]

async function build(nodeId: string, peers: Partial<EgressPeers> = {}) {
  const mem = makeInMemoryRecords('local-network')
  await mem.records.declare(egressRecordKinds)
  return { mem, ...(await buildOn(mem, nodeId, peers)) }
}

async function buildOn(
  mem: ReturnType<typeof makeInMemoryRecords>,
  nodeId: string,
  peers: Partial<EgressPeers> = {},
  log: EgressLogger = logger,
) {
  const store = RouteStore.of(mem.records)
  const refreshed: string[] = []
  const service = new EgressRoutesService({
    nodeId,
    store,
    peers: {
      listRuntimes: peers.listRuntimes ?? (async () => ({ nodeId: 'x', runtimes: [] })),
      refresh:
        peers.refresh ??
        (async (n) => {
          refreshed.push(n)
        }),
    },
    logger: log,
    controller: {
      logger: log,
      tmpRoot: dir,
      epoch: 1,
      executable: async () => {
        throw new Error('no binary in this spec')
      },
    },
  })
  services.push(service)
  return { store, service, refreshed }
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'egress-svc-'))
  services = []
})

afterEach(async () => {
  await Promise.all(services.map((s) => s.stop()))
})

describe('acquire', () => {
  it('answers wrong-node for a route that runs on another node: there is no relay', async () => {
    const { service } = await build('hub')
    const { id } = await service.upsertRoute(homeRoute('remote', 'agent-1'))
    expect(await service.acquire({ routeId: id, purpose: 'scrape' })).toMatchObject({
      ok: false,
      reason: 'wrong-node',
    })
  })

  it('answers unknown-route, then serves a route that runs here and records who asked', async () => {
    const { service } = await build('hub')
    expect(await service.acquire({ routeId: 'nope', purpose: 'p' })).toMatchObject({
      ok: false,
      reason: 'unknown-route',
    })
    const { id } = await service.upsertRoute(homeRoute('local', 'hub'))
    // The transport stamps the caller into the input; it is not part of the cap schema.
    const stamped = {
      routeId: id,
      purpose: 'scrape',
      callerAddonId: 'addon-scraper',
    }
    const got = await service.acquire(stamped)
    expect(got).toMatchObject({ ok: true, routeId: id })
    const [view] = await service.listRoutes()
    expect(view?.usedBy).toEqual([
      { addonId: 'addon-scraper', purpose: 'scrape', at: expect.any(Number) },
    ])
    expect(view?.runtime).toMatchObject({ state: 'ready', verdict: 'home' })
  })
})

describe('storage', () => {
  it('stores the node, never the runner id a forked addon calls with', async () => {
    const { service, mem } = await build('hub')
    const viaUpsert = await service.upsertRoute(homeRoute('a', 'hub/series-scraper'))
    const viaImport = await service.importRoute({
      externalKey: 'k1',
      route: homeRoute('b', 'hub/series-scraper'),
    })
    const store = RouteStore.of(mem.records)
    expect((await store.get(viaUpsert.id))?.route.nodeId).toBe('hub')
    expect((await store.get(viaImport.id))?.route.nodeId).toBe('hub')
    expect(await service.acquire({ routeId: viaUpsert.id, purpose: 'p' })).not.toMatchObject({
      reason: 'wrong-node',
    })
  })

  it('keeps a secret in the keychain: the row holds a marker, the view only a flag', async () => {
    const { service, mem } = await build('hub')
    const { id } = await service.upsertRoute({
      name: 'vpn',
      nodeId: 'agent-1',
      kind: 'vpn-wireguard',
      config: wg,
      secrets: { privateKey: SECRET },
    })
    expect(
      JSON.stringify([...(mem.tables.get('egress-routes') ?? new Map()).values()]),
    ).not.toContain(SECRET)
    const [view] = await service.listRoutes()
    expect(view?.secretsSet).toEqual({ privateKey: true, password: false })
    expect(JSON.stringify(view)).not.toContain(SECRET)
    const stored = await RouteStore.of(mem.records).get(id)
    expect(stored?.privateKey).toBe(SECRET)
  })

  it('keeps a stored secret when a save carries none, replaces it, and clears it on null', async () => {
    const { service, mem } = await build('hub')
    const store = RouteStore.of(mem.records)
    const base = {
      name: 'vpn',
      nodeId: 'agent-1',
      kind: 'vpn-wireguard',
      config: wg,
    } as const
    const { id } = await service.upsertRoute({
      ...base,
      secrets: { privateKey: SECRET },
    })
    await service.upsertRoute({ ...base, id, name: 'renamed' })
    expect((await store.get(id))?.privateKey).toBe(SECRET)
    const next = `${'C'.repeat(43)}=`
    await service.upsertRoute({ ...base, id, secrets: { privateKey: next } })
    expect((await store.get(id))?.privateKey).toBe(next)
    await service.upsertRoute({ ...base, id, secrets: { privateKey: null } })
    expect((await store.get(id))?.secretsSet.privateKey).toBe(false)
  })

  it('refuses an invalid WireGuard field before anything is stored', async () => {
    const { service, store } = await build('hub')
    await expect(
      service.upsertRoute({
        name: 'bad',
        nodeId: 'hub',
        kind: 'vpn-wireguard',
        config: { ...wg, endpoint: 'x\nPrivateKey = y' },
      }),
    ).rejects.toThrow(/endpoint/)
    expect(await store.list()).toEqual([])
  })
})

describe('proxy routes', () => {
  const proxy = (host: string, port: number): RouteInput => ({
    name: 'p',
    nodeId: 'hub',
    kind: 'proxy',
    config: { scheme: 'socks5', host, port },
    secrets: { password: SECRET },
  })

  it('refuses an empty host or an out-of-range port before anything is stored, never echoing a secret', async () => {
    const { service, store } = await build('hub')
    await expect(service.upsertRoute(proxy('  ', 1080))).rejects.toThrow(/proxy host/)
    for (const port of [0, 65536, 1.5]) {
      const err = await service
        .upsertRoute(proxy('proxy.example.com', port))
        .catch((e: unknown) => e)
      expect(String(err)).toMatch(/proxy port/)
      expect(String(err)).not.toContain(SECRET)
    }
    expect(await store.list()).toEqual([])
    await expect(service.upsertRoute(proxy('proxy.example.com', 1080))).resolves.toHaveProperty(
      'id',
    )
  })
})

describe('a stored row that stops parsing', () => {
  it('is warned about by id and reason, once, and its running controller is stopped', async () => {
    const warns: string[] = []
    const mem = makeInMemoryRecords('local-network')
    await mem.records.declare(egressRecordKinds)
    const { service } = await buildOn(
      mem,
      'hub',
      {},
      {
        ...logger,
        warn: (m: string) => {
          warns.push(m)
        },
      },
    )
    const { id } = await service.upsertRoute(homeRoute('r', 'hub'))
    expect((await service.listRuntimes()).runtimes).toHaveLength(1)

    // The row's configuration no longer parses for its kind (and carries a secret-looking field).
    await mem.records.kind(egressRecordKinds['egress-routes']).put({
      id,
      data: {
        name: 'r',
        nodeId: 'hub',
        kind: 'proxy',
        config: { scheme: 'nope', password: SECRET },
        createdAt: 1,
      },
    })
    await service.refreshRoutes()
    await service.refreshRoutes()

    expect((await service.listRuntimes()).runtimes).toEqual([])
    const lines = warns.filter((m) => m.includes(id))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/does not parse/)
    expect(lines[0]).not.toContain(SECRET)
  })
})

describe('multi-node', () => {
  it('tells the node a route lives on to refresh, and the node it left', async () => {
    const { service, refreshed } = await build('hub')
    const { id } = await service.upsertRoute(homeRoute('r', 'agent-1'))
    await service.upsertRoute(homeRoute('r', 'agent-2', id))
    await service.deleteRoute({ id })
    expect(refreshed).toEqual(['agent-1', 'agent-1', 'agent-2', 'agent-2'])
  })

  it('reports an unreachable node as a runtime of null, never as down', async () => {
    const { service } = await build('hub', {
      listRuntimes: async () => {
        throw new Error('node offline')
      },
    })
    await service.upsertRoute(homeRoute('far', 'agent-1'))
    const [view] = await service.listRoutes()
    expect(view?.runtime).toBeNull()
  })

  it('a node runs only the rows that name it, and stops a route that moved away', async () => {
    const { mem, service } = await build('hub')
    const { id } = await service.upsertRoute(homeRoute('r', 'hub'))
    expect((await service.listRuntimes()).runtimes.map((r) => r.routeId)).toEqual([id])
    const other = await buildOn(mem, 'agent-1')
    await other.service.refreshRoutes()
    expect((await other.service.listRuntimes()).runtimes).toEqual([])
    await service.upsertRoute(homeRoute('r', 'agent-1', id))
    expect((await service.listRuntimes()).runtimes).toEqual([])
    await other.service.refreshRoutes()
    expect((await other.service.listRuntimes()).runtimes.map((r) => r.routeId)).toEqual([id])
  })

  it('keeps what runs when the stored rows cannot be read (D49)', async () => {
    const { mem, service } = await build('hub')
    await service.upsertRoute(homeRoute('r', 'hub'))
    mem.failReads(true)
    expect((await service.refreshRoutes()).running).toBe(1)
    mem.failReads(false)
  })
})

describe('importRoute', () => {
  it('is idempotent by external key', async () => {
    const { service, store } = await build('hub')
    const first = await service.importRoute({
      externalKey: 'scraper:1',
      route: homeRoute('imported', 'hub'),
    })
    const second = await service.importRoute({
      externalKey: 'scraper:1',
      route: homeRoute('changed', 'hub'),
    })
    expect(first.created).toBe(true)
    expect(second).toEqual({ id: first.id, created: false })
    expect((await store.list()).map((r) => r.route.name)).toEqual(['imported'])
  })
})
