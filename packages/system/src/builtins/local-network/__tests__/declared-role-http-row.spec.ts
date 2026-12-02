/**
 * A declared address role (D1124) may be flagged on an address of EITHER palette: a
 * plain-http LAN row is in the http palette only, so resolving over the scheme the table is
 * shown in would silently answer the default for it.
 */
import type { NetworkInterfaceInfo } from 'node:os'
import type { ILocalNetworkProvider, IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubAddonContext } from './addon-context-stub.js'
import { makeMigrationsApi } from './migrations-api.js'
import { LocalNetworkAddon } from '../local-network.addon.js'

const LAN = '192.0.2.10'
const HTTP_ROW = `http://${LAN}:4443`

vi.mock('../../../http/lan-http-bind.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../http/lan-http-bind.js')>()
  return { ...original, readLanHttpState: () => ({ listening: false, error: null, port: 4480 }) }
})
vi.mock('../hub-mdns-ciao.js', () => ({
  createCiaoPublisher: () => ({ publish: async () => ({ stop: async () => undefined }) }),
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
  return { ...actual, networkInterfaces: () => ({ en0: [nic] }) }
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

async function start(): Promise<ILocalNetworkProvider> {
  const store: Record<string, unknown> = { bootSeeded: true }
  const ctx = stubAddonContext({
    id: 'local-network',
    logger: makeLogger(),
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
    addonConfig: {},
    dataDir: '/tmp/local-network-declared-http',
    kernel: { localNodeId: 'hub' },
    api: {
      ...makeMigrationsApi(),
      addressRoleSource: { listAddressRoles: { query: vi.fn(async () => [MEDIA]) } },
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

describe('a declared role flagged on a row only the http palette lists', () => {
  afterEach(async () => {
    for (const a of addons.splice(0)) await a.shutdown()
  })

  it('resolves to that row, in either table scheme and through getRoleEndpoints', async () => {
    const provider = await start()
    const book = await provider.setDeclaredAddressRole({
      roleId: MEDIA.id,
      baseUrl: HTTP_ROW,
      enabled: true,
    })
    expect(book.declaredRoles?.[0]).toMatchObject({ source: 'flagged', resolved: [HTTP_ROW] })
    const viaHttps = await provider.getAddresses({ scheme: 'https' })
    expect(viaHttps.rows.map((r) => r.baseUrl)).not.toContain(HTTP_ROW)
    expect(viaHttps.declaredRoles?.[0]?.resolved).toEqual([HTTP_ROW])
    const viaHttp = await provider.getAddresses({ scheme: 'http' })
    expect(viaHttp.declaredRoles?.[0]?.resolved).toEqual([HTTP_ROW])
    const eps = await provider.getRoleEndpoints({ roleId: MEDIA.id })
    expect(eps.endpoints.map((e) => e.baseUrl)).toEqual([HTTP_ROW])
  })
})
