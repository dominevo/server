/**
 * planning#994: on a stock install no addon provides `address-role-source` (media-library is
 * optional), so every `getAddresses` poll got "Service ... is not found" and warned. An
 * absent provider means "no declarations"; a call that FAILED stays unreadable (D49).
 */
import type { NetworkInterfaceInfo } from 'node:os'
import type { ILocalNetworkProvider, IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubAddonContext } from './addon-context-stub.js'
import { LocalNetworkAddon } from '../local-network.addon.js'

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

async function start(
  query: () => Promise<never[]>,
  logger: IScopedLogger,
): Promise<ILocalNetworkProvider> {
  const store: Record<string, unknown> = { bootSeeded: true }
  const ctx = stubAddonContext({
    id: 'local-network',
    logger,
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
    addonConfig: {},
    dataDir: '/tmp/local-network-role-source-absent',
    kernel: { localNodeId: 'hub' },
    api: { addressRoleSource: { listAddressRoles: { query } } },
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

const unreadableWarns = (logger: IScopedLogger): number =>
  vi
    .mocked(logger.warn)
    .mock.calls.filter((c) => String(c[0]).includes('address role declarations unreadable')).length

describe('address-role-source provider absent', () => {
  afterEach(async () => {
    for (const a of addons.splice(0)) await a.shutdown()
  })

  it('reads as no declarations: an empty list, no warning, however often it is polled', async () => {
    const logger = makeLogger()
    const query = vi.fn(async () => {
      throw new Error(
        "Service 'address-role-source.address-role-source.listAddressRoles' is not found.",
      )
    })
    const provider = await start(query, logger)
    for (let i = 0; i < 5; i++) {
      const book = await provider.getAddresses({ scheme: 'https' })
      expect(book.declaredRoles).toEqual([])
    }
    expect(unreadableWarns(logger)).toBe(0)
  })

  it('a call that FAILED stays unreadable: no declaredRoles, a warning', async () => {
    const logger = makeLogger()
    const query = vi.fn(async () => {
      throw new Error('boom')
    })
    const provider = await start(query, logger)
    const book = await provider.getAddresses({ scheme: 'https' })
    expect(book.declaredRoles).toBeUndefined()
    expect(unreadableWarns(logger)).toBeGreaterThan(0)
  })
})
