/**
 * planning#994: on a stock install no addon provides `address-role-source` (media-library is
 * optional), so every `getAddresses` poll got "Service ... is not found" and warned. An
 * absent provider means "no declarations"; a call that FAILED stays unreadable (D49).
 */
import type { NetworkInterfaceInfo } from 'node:os'
import type { AddressRoleDecl, ILocalNetworkProvider, IScopedLogger } from '@dominevo/types'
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

interface Wiring {
  /** `getCapability` answer: providers listed, or a registry that does not answer. */
  readonly providers: () => readonly string[] | 'no-answer'
  readonly query: () => Promise<readonly AddressRoleDecl[]>
}

async function start(
  wiring: Wiring,
  logger: IScopedLogger,
  noRoleSource = false,
): Promise<ILocalNetworkProvider> {
  const store: Record<string, unknown> = { bootSeeded: true }
  const ctx = stubAddonContext({
    id: 'local-network',
    logger,
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
    addonConfig: {},
    dataDir: '/tmp/local-network-role-source-absent',
    kernel: { localNodeId: 'hub' },
    api: {
      ...(noRoleSource ? {} : { addressRoleSource: { listAddressRoles: { query: wiring.query } } }),
      capabilities: {
        getCapability: {
          query: vi.fn(async () => {
            const providers = wiring.providers()
            if (providers === 'no-answer') throw new Error('registry unreachable')
            return { providers }
          }),
        },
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

const NOT_FOUND = "Service 'address-role-source.address-role-source.listAddressRoles' is not found."
const MEDIA: AddressRoleDecl = {
  id: 'media-library:media',
  owner: 'media-library',
  labelKey: 'k',
  label: 'Media playback',
  cardinality: 'many',
  default: { follow: 'connection' },
}
const HTTP_ROW = 'http://192.0.2.10:4443'
const setRole = { roleId: MEDIA.id, baseUrl: HTTP_ROW, enabled: true }

const unreadableWarns = (logger: IScopedLogger): number =>
  vi
    .mocked(logger.warn)
    .mock.calls.filter((c) => String(c[0]).includes('address role declarations unreadable')).length

const warnCount = (logger: IScopedLogger): number => unreadableWarns(logger)

describe('address-role-source', () => {
  afterEach(async () => {
    for (const a of addons.splice(0)) await a.shutdown()
  })

  it('no registered provider reads as no declarations: empty list, no warning, never queried', async () => {
    const logger = makeLogger()
    const query = vi.fn(async () => {
      throw new Error(NOT_FOUND)
    })
    const provider = await start({ providers: () => [], query }, logger)
    for (let i = 0; i < 5; i++) {
      const book = await provider.getAddresses({ scheme: 'https' })
      expect(book.declaredRoles).toEqual([])
    }
    expect(warnCount(logger)).toBe(0)
    expect(query).not.toHaveBeenCalled()
  })

  it('a provider that IS registered but answers SERVICE_NOT_FOUND is transient: unreadable, warned once', async () => {
    const logger = makeLogger()
    const query = vi.fn(async () => {
      throw new Error(NOT_FOUND)
    })
    const provider = await start({ providers: () => ['media-library'], query }, logger)
    for (let i = 0; i < 3; i++) {
      const book = await provider.getAddresses({ scheme: 'https' })
      expect(book.declaredRoles).toBeUndefined()
    }
    expect(warnCount(logger)).toBe(1)
  })

  it('a registry that does not answer proves no absence', async () => {
    const logger = makeLogger()
    const query = vi.fn(async () => {
      throw new Error(NOT_FOUND)
    })
    const provider = await start({ providers: () => 'no-answer', query }, logger)
    const book = await provider.getAddresses({ scheme: 'https' })
    expect(book.declaredRoles).toBeUndefined()
    expect(warnCount(logger)).toBe(1)
  })

  it('recovers: absent, then a provider registers and its roles appear', async () => {
    const logger = makeLogger()
    let registered: readonly string[] = []
    const provider = await start(
      { providers: () => registered, query: vi.fn(async () => [MEDIA]) },
      logger,
    )
    expect((await provider.getAddresses({ scheme: 'https' })).declaredRoles).toEqual([])
    registered = ['media-library']
    const book = await provider.getAddresses({ scheme: 'https' })
    expect(book.declaredRoles?.map((r) => r.roleId)).toEqual([MEDIA.id])
    expect(warnCount(logger)).toBe(0)
  })

  it('flagging a role: undeclared on real absence, unreadable when the read failed', async () => {
    const absent = await start({ providers: () => [], query: vi.fn(async () => []) }, makeLogger())
    await expect(absent.setDeclaredAddressRole(setRole)).rejects.toThrow(/address-role-undeclared/)
    const failing = await start(
      {
        providers: () => ['media-library'],
        query: vi.fn(async () => {
          throw new Error(NOT_FOUND)
        }),
      },
      makeLogger(),
    )
    await expect(failing.setDeclaredAddressRole(setRole)).rejects.toThrow(/address-role-unreadable/)
  })

  it('the ctx.api-undefined branch warns on the transition, not per poll', async () => {
    const logger = makeLogger()
    const provider = await start(
      { providers: () => [], query: vi.fn(async () => []) },
      logger,
      true,
    )
    for (let i = 0; i < 3; i++) await provider.getAddresses({ scheme: 'https' })
    expect(warnCount(logger)).toBe(1)
  })
})
