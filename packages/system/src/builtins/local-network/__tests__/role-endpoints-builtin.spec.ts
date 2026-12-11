/**
 * `getRoleEndpoints` is readable by any signed-in session. Of the built-in roles it answers
 * `publicEndpoint` only, from the same resolution `getAddresses().roles.publicEndpoint`
 * reports; `internal`, `appConnections` and `notificationTaps` stay unknown to it.
 */
import type { NetworkInterfaceInfo } from 'node:os'
import type { ILocalNetworkProvider, IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubAddonContext } from './addon-context-stub.js'
import { LocalNetworkAddon } from '../local-network.addon.js'

const PUBLIC = 'https://hub.example.org'

const host = vi.hoisted(() => ({ hasLan: true }))

vi.mock('../../../http/lan-http-bind.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../http/lan-http-bind.js')>()
  return {
    ...original,
    readLanHttpState: () => ({ listening: false, error: null, port: 4480 }),
  }
})
vi.mock('../hub-mdns-ciao.js', () => ({
  createCiaoPublisher: () => ({
    publish: async () => ({ stop: async () => undefined }),
  }),
}))
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  const nic: NetworkInterfaceInfo = {
    address: '192.0.2.10',
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:00:00:00:00:00',
    internal: false,
    cidr: '192.0.2.10/24',
  }
  return {
    ...actual,
    networkInterfaces: () => (host.hasLan ? { en0: [nic] } : {}),
  }
})

const MEDIA = {
  id: 'media-library:media',
  owner: 'media-library',
  labelKey: 'k',
  label: 'Media playback',
  cardinality: 'many',
  default: { follow: 'connection' },
} as const

function makeLogger(): IScopedLogger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  }
}

const addons: LocalNetworkAddon[] = []

async function start(seed: Record<string, unknown> = {}): Promise<ILocalNetworkProvider> {
  const store: Record<string, unknown> = { bootSeeded: true, ...seed }
  const ctx = stubAddonContext({
    id: 'local-network',
    logger: makeLogger(),
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
    addonConfig: {},
    dataDir: '/tmp/local-network-role-endpoints-builtin',
    kernel: { localNodeId: 'hub' },
    api: {
      addressRoleSource: {
        listAddressRoles: { query: vi.fn(async () => [MEDIA]) },
      },
    },
    settings: {
      readAddonStore: vi.fn(async () => ({ ...store })),
      writeAddonStore: vi.fn(async (patch: Record<string, unknown>) => {
        Object.assign(store, patch)
      }),
      readDeviceStore: vi.fn(async () => ({})),
      writeDeviceStore: vi.fn(async () => undefined),
      getSection: vi.fn(async () => ({ port: 4443 })),
      setSection: vi.fn(async () => undefined),
    },
  })
  const addon = new LocalNetworkAddon()
  addons.push(addon)
  const result = await addon.initialize(ctx)
  const registrations = result && 'providers' in result && result.providers ? result.providers : []
  const registered = registrations.find((r) => r.capability.name === 'local-network')
  if (registered === undefined) throw new Error('local-network provider not registered')
  // Documented type boundary: the registration carries the provider untyped.
  return registered.provider as ILocalNetworkProvider
}

describe('getRoleEndpoints and the built-in roles', () => {
  afterEach(async () => {
    host.hasLan = true
    for (const a of addons.splice(0)) await a.shutdown()
  })

  it('answers publicEndpoint with the address getAddresses reports (flagged)', async () => {
    const provider = await start({ publicEndpointUrl: PUBLIC })
    const role = (await provider.getAddresses({ scheme: 'https' })).roles.publicEndpoint
    expect(role).toMatchObject({ resolved: PUBLIC, source: 'flagged' })
    const eps = await provider.getRoleEndpoints({ roleId: 'publicEndpoint' })
    expect(eps.roleId).toBe('publicEndpoint')
    expect(eps.follow).toBe('publicEndpoint')
    expect(eps.endpoints.map((e) => e.baseUrl)).toEqual([PUBLIC])
  })

  it('answers publicEndpoint with the automatic resolution, not a ranking of its own', async () => {
    const provider = await start()
    const role = (await provider.getAddresses({ scheme: 'https' })).roles.publicEndpoint
    expect(role.resolved).not.toBeNull()
    const eps = await provider.getRoleEndpoints({ roleId: 'publicEndpoint' })
    expect(eps.endpoints.map((e) => e.baseUrl)).toEqual([role.resolved])
  })

  it('keeps internal, appConnections and notificationTaps unknown', async () => {
    const provider = await start({ publicEndpointUrl: PUBLIC })
    const roles = (await provider.getAddresses({ scheme: 'https' })).roles
    // The fixture must HAVE an internal address, or an empty answer proves nothing.
    expect(roles.internal.resolved).not.toBeNull()
    for (const roleId of ['internal', 'appConnections', 'notificationTaps']) {
      expect(await provider.getRoleEndpoints({ roleId })).toEqual({
        roleId,
        follow: 'connection',
        endpoints: [],
      })
    }
  })

  it('answers no endpoint when nothing resolves: never loopback, never a substitute', async () => {
    host.hasLan = false
    const provider = await start()
    const role = (await provider.getAddresses({ scheme: 'https' })).roles.publicEndpoint
    expect(role.resolved).toBeNull()
    expect(await provider.getRoleEndpoints({ roleId: 'publicEndpoint' })).toEqual({
      roleId: 'publicEndpoint',
      follow: 'publicEndpoint',
      endpoints: [],
    })
  })

  it('still answers a role an addon declared', async () => {
    const provider = await start()
    const lan = 'https://192.0.2.10:4443'
    await provider.setDeclaredAddressRole({
      roleId: MEDIA.id,
      baseUrl: lan,
      enabled: true,
    })
    const eps = await provider.getRoleEndpoints({ roleId: MEDIA.id })
    expect(eps.follow).toBe('connection')
    expect(eps.endpoints.map((e) => e.baseUrl)).toEqual([lan])
  })
})
