/**
 * local-network — the public tunnel hostname is pull-reconciled from `network-access.getStatus`
 * (the `NetworkTunnelStarted` event is lossy, D8/D49), behind the reads: no read of the addresses
 * waits for a tunnel, a change it finds is told, and a write of the address book sees the tunnel's
 * address.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type AddressRoleDecl,
  EventCategory,
  type HubAddressBook,
  type ILocalNetworkProvider,
  type IScopedLogger,
  type NetworkAccessStatus,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalNetworkAddon } from '../local-network.addon.js'
import { stubAddonContext } from './addon-context-stub.js'

vi.mock('../hub-mdns-ciao.js', () => ({
  createCiaoPublisher: () => ({ publish: async () => ({ stop: async () => undefined }) }),
}))

const osInterfaces = vi.hoisted(() => vi.fn())
const realInterfaces = vi.hoisted(() => ({
  fn: () => ({}) as ReturnType<typeof import('node:os').networkInterfaces>,
}))
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  osInterfaces.mockImplementation(actual.networkInterfaces)
  realInterfaces.fn = actual.networkInterfaces
  return {
    ...actual,
    default: { ...actual, networkInterfaces: osInterfaces },
    networkInterfaces: osInterfaces,
  }
})

const TUNNEL_HOST = 'hub.example-tunnel.test'
const TUNNEL_SOURCE = { type: 'addon', id: 'tunnel' } as const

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

type StatusReader = () => Promise<NetworkAccessStatus>

interface TunnelEvent {
  readonly source: { readonly type: string; readonly id: string }
  readonly data: { readonly url?: string; readonly stable?: boolean }
}

interface Started {
  readonly provider: ILocalNetworkProvider
  /** How often the addon told that the addresses changed. */
  readonly told: () => number
  readonly tunnelStarted: () => void
  readonly tunnelStopped: () => void
  readonly store: Readonly<Record<string, unknown>>
}

interface StartOptions {
  /** What the capability registry lists for `network-access`; absent: no registry to ask. */
  readonly registered?: () => Promise<readonly string[]>
}

const addons: LocalNetworkAddon[] = []

const ROLE: AddressRoleDecl = {
  id: 'media-library:media',
  owner: 'media-library',
  labelKey: 'k',
  label: 'Media playback',
  cardinality: 'many',
  default: { follow: 'connection' },
}

async function start(
  dataDir: string,
  getStatus: StatusReader,
  { registered }: StartOptions = {},
): Promise<Started> {
  const emit = vi.fn<(event: { readonly category: string }) => void>()
  const handlers = new Map<string, (event: TunnelEvent) => void>()
  const store: Record<string, unknown> = { 'httpEnabled@hub': false }
  const ctx = stubAddonContext({
    id: 'local-network',
    logger: makeLogger(),
    eventBus: {
      emit,
      subscribe: (filter: { readonly category: string }, handler: (event: TunnelEvent) => void) => {
        handlers.set(filter.category, handler)
        return () => undefined
      },
    },
    addonConfig: {},
    dataDir,
    kernel: { localNodeId: 'hub' },
    api: {
      networkAccess: { getStatus: { query: getStatus } },
      addressRoleSource: { listAddressRoles: { query: async () => [ROLE] } },
      ...(registered === undefined
        ? {}
        : {
            capabilities: {
              getCapability: { query: async () => ({ providers: await registered() }) },
            },
          }),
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
  const own = registrations.find((r) => r.capability.name === 'local-network')
  if (own === undefined) throw new Error('local-network provider not registered')
  // Documented type boundary: the registration carries the provider untyped.
  const provider = own.provider as ILocalNetworkProvider
  return {
    provider,
    store,
    told: () =>
      emit.mock.calls.filter(([e]) => e.category === EventCategory.LocalNetworkChanged).length,
    tunnelStarted: () =>
      handlers.get(EventCategory.NetworkTunnelStarted)?.({
        source: TUNNEL_SOURCE,
        data: { url: `https://${TUNNEL_HOST}`, stable: true },
      }),
    tunnelStopped: () =>
      handlers.get(EventCategory.NetworkTunnelStopped)?.({ source: TUNNEL_SOURCE, data: {} }),
  }
}

const connected = (stable: boolean): NetworkAccessStatus => ({
  connected: true,
  endpoint: {
    url: `https://${TUNNEL_HOST}`,
    hostname: TUNNEL_HOST,
    port: 443,
    protocol: 'https',
    stable,
  },
})

async function publicEndpoint(provider: ILocalNetworkProvider): Promise<string | null> {
  const book = await provider.getAddresses({ scheme: 'https' })
  return book.roles.publicEndpoint.resolved
}

const down: NetworkAccessStatus = { connected: false, endpoint: null }
const never: StatusReader = () => new Promise(() => undefined)

/** Moves only the clock, past the least time between two pulls. No timer runs. */
function later(): void {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 })
}

/** Lets the answers that are already there be taken. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('local-network tunnel hostname reconcile', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-network-tunnel-'))
  })
  afterEach(async () => {
    vi.useRealTimers()
    for (const addon of addons.splice(0)) await addon.shutdown()
    osInterfaces.mockImplementation(realInterfaces.fn)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('a missed start event: a connected stable tunnel becomes the public endpoint', async () => {
    const { provider } = await start(dir, async () => connected(true))
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
  })

  it('a failed read keeps the hostname already known', async () => {
    let fail = false
    const { provider } = await start(dir, async () => {
      if (fail) throw new Error('no provider')
      return connected(true)
    })
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
    fail = true
    later()
    await publicEndpoint(provider)
    await settle()
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
  })

  it('a disconnected tunnel clears the hostname', async () => {
    // Pin the host: with no LAN interface (a CI container) the cleared role resolves to null,
    // with one it falls back to the LAN address. Either way the tunnel host must be gone; the
    // empty set makes the null branch the one this spec always exercises.
    osInterfaces.mockReturnValue({})
    let up = true
    const { provider } = await start(dir, async () => (up ? connected(true) : down))
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
    up = false
    later()
    await publicEndpoint(provider)
    await settle()
    expect(await publicEndpoint(provider)).toBeNull()
  })

  it('no read of the addresses waits for the tunnel: its answer is in the next one', async () => {
    let answer: (status: NetworkAccessStatus) => void = () => undefined
    const { provider } = await start(
      dir,
      () => new Promise<NetworkAccessStatus>((resolve) => (answer = resolve)),
    )
    // No timer is moved: a read that waited for the tunnel would not end.
    expect(await publicEndpoint(provider)).not.toBe(`https://${TUNNEL_HOST}`)
    await provider.getConnectionEndpoints({})
    answer(connected(true))
    await settle()
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
  })

  it('tells a change that no tunnel event told, once', async () => {
    const { provider, told } = await start(dir, async () => connected(true))
    await settle()
    expect(told()).toBe(1)
    later()
    await publicEndpoint(provider)
    await settle()
    expect(told()).toBe(1)
  })

  it('finds a tunnel although nobody reads the addresses', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    let up = false
    const { provider } = await start(dir, async () => (up ? connected(true) : down))
    await settle()
    up = true
    vi.advanceTimersByTime(30_000)
    await settle()
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
  })

  it('asks no tunnel while the registry lists none, and keeps the hostname', async () => {
    const getStatus = vi.fn(async () => connected(true))
    let listed: readonly string[] = ['tunnel']
    const { provider } = await start(dir, getStatus, { registered: async () => listed })
    await settle()
    expect(getStatus).toHaveBeenCalledTimes(1)
    listed = []
    later()
    await publicEndpoint(provider)
    await settle()
    expect(getStatus).toHaveBeenCalledTimes(1)
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
  })

  it('asks the tunnel when the registry does not answer', async () => {
    const { provider } = await start(dir, async () => connected(true), {
      registered: () => Promise.reject(new Error('registry unreachable')),
    })
    await settle()
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
  })

  it('an answer that a tunnel event overtook changes nothing', async () => {
    let answer: (status: NetworkAccessStatus) => void = () => undefined
    let read: StatusReader = async () => connected(true)
    const { provider, tunnelStopped } = await start(dir, () => read())
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
    read = () => new Promise<NetworkAccessStatus>((resolve) => (answer = resolve))
    later()
    await publicEndpoint(provider)
    await settle()
    tunnelStopped()
    answer(connected(true))
    await settle()
    expect(await publicEndpoint(provider)).not.toBe(`https://${TUNNEL_HOST}`)
  })

  it('a stop during the pull at start wins over its answer, with no hostname known yet', async () => {
    let answer: (status: NetworkAccessStatus) => void = () => undefined
    const { provider, tunnelStopped, told } = await start(
      dir,
      () => new Promise<NetworkAccessStatus>((resolve) => (answer = resolve)),
    )
    tunnelStopped()
    answer(connected(true))
    await settle()
    expect(await publicEndpoint(provider)).not.toBe(`https://${TUNNEL_HOST}`)
    expect(told()).toBe(0)
  })

  it('a start that names the known hostname wins over an answer that the tunnel is down', async () => {
    let answer: (status: NetworkAccessStatus) => void = () => undefined
    let read: StatusReader = async () => connected(true)
    const { provider, tunnelStarted } = await start(dir, () => read())
    expect(await publicEndpoint(provider)).toContain(TUNNEL_HOST)
    read = () => new Promise<NetworkAccessStatus>((resolve) => (answer = resolve))
    later()
    await publicEndpoint(provider)
    await settle()
    tunnelStarted()
    answer(down)
    await settle()
    expect(await publicEndpoint(provider)).toBe(`https://${TUNNEL_HOST}`)
  })

  it.each<readonly [string, (provider: ILocalNetworkProvider) => Promise<HubAddressBook>]>([
    [
      'a role',
      (p) =>
        p.setAddressRole({
          role: 'publicEndpoint',
          baseUrl: `https://${TUNNEL_HOST}`,
          enabled: true,
        }),
    ],
    [
      'a declared role',
      (p) =>
        p.setDeclaredAddressRole({
          roleId: ROLE.id,
          baseUrl: `https://${TUNNEL_HOST}`,
          enabled: true,
        }),
    ],
  ])('a flag for %s set while the tunnel is asked finds the address of the tunnel', async (_name, set) => {
    let answer: (status: NetworkAccessStatus) => void = () => undefined
    const { provider, store } = await start(
      dir,
      () => new Promise<NetworkAccessStatus>((resolve) => (answer = resolve)),
    )
    const done = set(provider)
    await settle()
    answer(connected(true))
    const row = (await done).rows.find((r) => r.baseUrl === `https://${TUNNEL_HOST}`)
    expect(row).toMatchObject({ detected: true, custom: false })
    expect(store['customAddresses'] ?? []).toEqual([])
  })

  it('a tunnel that does not answer holds a write no longer than the limit', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const { provider } = await start(dir, never)
    const added = provider.addCustomAddress({ baseUrl: 'https://hub.example.org', label: '' })
    await vi.advanceTimersByTimeAsync(2_000)
    expect((await added).rows.map((r) => r.baseUrl)).toContain('https://hub.example.org')
  })
})
