/**
 * Hub mDNS advertisement (D838): the announcement is built from the address
 * book's `internal` role and nothing else, carries no secret, follows a role
 * change, and a failing responder never escapes `start()`.
 */
import type { HubAddressBook, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  buildHubAnnouncement,
  HubMdnsAdvertiser,
  type HubMdnsAnnouncement,
  type HubMdnsPublisher,
  internalUrlOf,
  mdnsRolesOf,
} from '../hub-mdns.js'

const SIGN_IN_LAN = 'https://192.0.2.10:4443'
const OTHER = 'https://hub.example-tunnel.test'

interface Logged {
  readonly level: 'info' | 'warn'
  readonly message: string
}

function makeLogger(sink: Logged[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: (message) => void sink.push({ level: 'info', message }),
    warn: (message) => void sink.push({ level: 'warn', message }),
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

class FakePublisher implements HubMdnsPublisher {
  readonly published: HubMdnsAnnouncement[] = []
  stops = 0
  failNext: Error | null = null
  async publish(announcement: HubMdnsAnnouncement) {
    if (this.failNext) {
      const err = this.failNext
      this.failNext = null
      throw err
    }
    this.published.push(announcement)
    return {
      stop: async () => {
        this.stops += 1
      },
    }
  }
}

function setup(initial: string | null) {
  const publisher = new FakePublisher()
  const logs: Logged[] = []
  const state: {
    url: string | null
    appConnections: readonly string[]
    publicEndpoint: string | null
  } = { url: initial, appConnections: [], publicEndpoint: null }
  const advertiser = new HubMdnsAdvertiser({
    publisher,
    logger: makeLogger(logs),
    nodeId: 'hub',
    version: '1.2.3',
    readRoles: async () => ({
      internalUrl: state.url,
      appConnections: state.appConnections,
      publicEndpoint: state.publicEndpoint,
    }),
  })
  return { publisher, logs, state, advertiser }
}

function book(
  internal: string | null,
  publicEndpoint: string | null,
): Pick<HubAddressBook, 'roles'> {
  const role = (resolved: string | null) => ({
    flagged: null,
    resolved,
    source: resolved === null ? ('none' as const) : ('auto' as const),
  })
  return {
    roles: {
      appConnections: { flagged: [], resolved: [], source: 'auto' },
      notificationTaps: role(null),
      internal: role(internal),
      publicEndpoint: role(publicEndpoint),
    },
  }
}

describe('hub mDNS announcement', () => {
  it('advertises the internal-role address, its port, and a TXT with no secret', () => {
    const a = buildHubAnnouncement({
      nodeId: 'hub',
      version: '1.2.3',
      internalUrl: SIGN_IN_LAN,
    })
    expect(a).toEqual({
      name: 'dominevo-hub',
      type: 'dominevo',
      port: 4443,
      address: '192.0.2.10',
      txt: { nodeId: 'hub', role: 'hub', url: SIGN_IN_LAN, version: '1.2.3' },
    })
    // Whatever the TXT carries, it names no credential and no namespace.
    expect(Object.keys(a?.txt ?? {}).toSorted()).toEqual(['nodeId', 'role', 'url', 'version'])
  })

  it('announces the hub id in the TXT and the instance name, so two hubs are told apart (#494)', () => {
    const a = buildHubAnnouncement({
      nodeId: 'hub',
      hubId: 'hub-0123456789abcdef',
      version: null,
      internalUrl: SIGN_IN_LAN,
    })
    expect(a?.txt['hubId']).toBe('hub-0123456789abcdef')
    expect(a?.name).toBe('dominevo-hub-0123456789abcdef')
    // The mesh node id stays `hub` on every hub; only the announced identity differs.
    expect(a?.txt['nodeId']).toBe('hub')
  })

  it('never announces a hub id that is not a generated one', () => {
    const a = buildHubAnnouncement({
      nodeId: 'hub',
      hubId: 'hub',
      version: null,
      internalUrl: SIGN_IN_LAN,
    })
    expect(a?.txt).not.toHaveProperty('hubId')
    expect(a?.name).toBe('dominevo-hub')
  })

  it('takes the address from the role the book resolved, never another one', () => {
    expect(internalUrlOf(book(SIGN_IN_LAN, OTHER))).toBe(SIGN_IN_LAN)
  })

  it('advertises nothing when no address qualifies or it is not https', () => {
    expect(buildHubAnnouncement({ nodeId: 'hub', version: null, internalUrl: null })).toBeNull()
    expect(
      buildHubAnnouncement({
        nodeId: 'hub',
        version: null,
        internalUrl: 'http://192.0.2.10:4080',
      }),
    ).toBeNull()
  })

  it('leaves the A record unrestricted for a DNS name and omits an unknown version', () => {
    const a = buildHubAnnouncement({
      nodeId: 'hub',
      version: null,
      internalUrl: 'https://dominevo.lan:4443',
    })
    expect(a?.address).toBeNull()
    expect(a?.txt).not.toHaveProperty('version')
  })
})

describe('hub mDNS connection addresses', () => {
  const LAN_HTTP = 'http://192.0.2.10:4480'
  const TUNNEL = 'https://hub.example-tunnel.test'
  const base = {
    nodeId: 'hub',
    version: null,
    internalUrl: SIGN_IN_LAN,
  } as const

  it('carries local https (url), local http and the public endpoint', () => {
    const a = buildHubAnnouncement({
      ...base,
      appConnections: [LAN_HTTP, SIGN_IN_LAN, TUNNEL],
      publicEndpoint: TUNNEL,
    })
    expect(a?.txt['url']).toBe(SIGN_IN_LAN)
    expect(a?.txt['httpUrl']).toBe(LAN_HTTP)
    expect(a?.txt['publicUrl']).toBe(TUNNEL)
    expect(a?.txt).not.toHaveProperty('publicUrls')
  })

  it('omits the keys of a kind that is absent', () => {
    const a = buildHubAnnouncement({
      ...base,
      appConnections: [SIGN_IN_LAN],
      publicEndpoint: SIGN_IN_LAN,
    })
    expect(Object.keys(a?.txt ?? {}).toSorted()).toEqual(['nodeId', 'role', 'url'])
  })

  it('lists the other public app connections in publicUrls, never a LAN address', () => {
    const a = buildHubAnnouncement({
      ...base,
      appConnections: [LAN_HTTP, 'https://hub.local:4443', TUNNEL, 'https://alt.example.test'],
      publicEndpoint: TUNNEL,
    })
    expect(a?.txt['publicUrls']).toBe('https://alt.example.test')
  })

  it('keeps every TXT string within 255 bytes, dropping whole entries', () => {
    const many = Array.from({ length: 20 }, (_, i) => `https://host-${i}.${'x'.repeat(30)}.test`)
    const a = buildHubAnnouncement({
      ...base,
      appConnections: [LAN_HTTP, ...many],
      publicEndpoint: `https://${'y'.repeat(300)}.test`,
    })
    for (const [k, v] of Object.entries(a?.txt ?? {})) {
      expect(Buffer.byteLength(`${k}=${v}`)).toBeLessThanOrEqual(255)
    }
    expect(a?.txt).not.toHaveProperty('publicUrl')
    const list = a?.txt['publicUrls']?.split(',') ?? []
    expect(list.length).toBeGreaterThan(0)
    expect(list.length).toBeLessThan(20)
    expect(list.every((u) => many.includes(u))).toBe(true)
  })

  it('re-announces when the public endpoint appears or goes', async () => {
    const { publisher, state, advertiser } = setup(SIGN_IN_LAN)
    await advertiser.start()
    state.publicEndpoint = TUNNEL
    await advertiser.sync()
    state.publicEndpoint = null
    await advertiser.sync()
    expect(publisher.published.map((p) => p.txt['publicUrl'])).toEqual([
      undefined,
      TUNNEL,
      undefined,
    ])
  })
})

describe('HubMdnsAdvertiser', () => {
  it('publishes once at start and not again while the address is unchanged', async () => {
    const { publisher, advertiser } = setup(SIGN_IN_LAN)
    await advertiser.start()
    await advertiser.sync()
    expect(publisher.published).toHaveLength(1)
    expect(publisher.published[0]?.txt['url']).toBe(SIGN_IN_LAN)
  })

  it('re-announces on the new address when the role changes, withdrawing the old one', async () => {
    const { publisher, state, advertiser } = setup(SIGN_IN_LAN)
    await advertiser.start()
    state.url = 'https://10.0.0.5:4443'
    await advertiser.sync()
    expect(publisher.published.map((p) => p.txt['url'])).toEqual([
      SIGN_IN_LAN,
      'https://10.0.0.5:4443',
    ])
    expect(publisher.stops).toBe(1)
  })

  it('withdraws when no address qualifies any more, and stops cleanly', async () => {
    const { publisher, state, advertiser } = setup(SIGN_IN_LAN)
    await advertiser.start()
    state.url = null
    await advertiser.sync()
    expect(publisher.stops).toBe(1)
    state.url = SIGN_IN_LAN
    await advertiser.sync()
    await advertiser.stop()
    expect(publisher.published).toHaveLength(2)
    expect(publisher.stops).toBe(2)
  })

  it('does not throw out of start() when the responder fails, and logs it', async () => {
    const { publisher, logs, advertiser } = setup(SIGN_IN_LAN)
    publisher.failNext = new Error('EADDRINUSE 5353')
    await expect(advertiser.start()).resolves.toBeUndefined()
    expect(logs.some((l) => l.level === 'warn' && l.message.includes('could not advertise'))).toBe(
      true,
    )
    // A later sync recovers once the responder works.
    await advertiser.sync()
    expect(publisher.published).toHaveLength(1)
  })

  it('does not throw when reading the address book fails', async () => {
    const publisher = new FakePublisher()
    const advertiser = new HubMdnsAdvertiser({
      publisher,
      logger: makeLogger([]),
      nodeId: 'hub',
      version: null,
      readRoles: async () => {
        throw new Error('address book down')
      },
    })
    await expect(advertiser.start()).resolves.toBeUndefined()
    expect(publisher.published).toHaveLength(0)
  })

  it('does not announce after stop()', async () => {
    const { publisher, advertiser } = setup(SIGN_IN_LAN)
    await advertiser.stop()
    await advertiser.sync()
    expect(publisher.published).toHaveLength(0)
  })
})

describe('hub mDNS with an http internal address (planning#818)', () => {
  const HTTP_INTERNAL = 'http://192.0.2.10:4480'

  function bookWithRows(internal: string, withTwin: boolean) {
    const row = (baseUrl: string, priority: number) => ({
      baseUrl,
      priority,
      label: 'LAN',
      kind: 'lan-ipv4' as const,
      interfaceKind: 'lan' as const,
      plausible: true,
      plausibleReason: '',
      detected: true,
      custom: false,
      flags: [],
      inUse: [],
      eligible: ['internal' as const],
    })
    return {
      ...book(internal, null),
      rows: [row(HTTP_INTERNAL, 0), ...(withTwin ? [row('https://192.0.2.10:4443', 0.5)] : [])],
    }
  }

  it('advertises the https twin of the same host and leaves the role alone', () => {
    const roles = mdnsRolesOf(bookWithRows(HTTP_INTERNAL, true))
    expect(roles.internalUrl).toBe(HTTP_INTERNAL)
    const a = buildHubAnnouncement({ nodeId: 'hub', version: null, ...roles })
    expect(a?.port).toBe(4443)
    expect(a?.txt['url']).toBe('https://192.0.2.10:4443')
  })

  it('picks the lowest-priority https row, skipping other hosts and rows not eligible for internal', () => {
    const base = bookWithRows(HTTP_INTERNAL, false)
    const mk = (
      baseUrl: string,
      priority: number,
      eligible: readonly ('internal' | 'appConnections')[],
    ) => ({
      ...base.rows[0]!,
      baseUrl,
      priority,
      eligible,
    })
    const rows = [
      base.rows[0]!,
      mk('https://192.0.2.10:9000', 0.9, ['internal']),
      mk('https://192.0.2.10:4443', 0.5, ['internal']),
      mk('https://192.0.2.10:7000', 0.1, ['appConnections']),
      mk('https://192.0.2.99:4400', 0.2, ['internal']),
    ]
    expect(mdnsRolesOf({ ...base, rows }).internalHttpsTwin).toBe('https://192.0.2.10:4443')
  })

  it('matches a bracketed IPv6 host', () => {
    const base = bookWithRows('http://[2001:db8::1]:4480', false)
    const rows = [
      {
        ...base.rows[0]!,
        baseUrl: 'https://[2001:db8::1]:4443',
        eligible: ['internal' as const],
      },
    ]
    const roles = mdnsRolesOf({ ...base, rows })
    expect(roles.internalHttpsTwin).toBe('https://[2001:db8::1]:4443')
    expect(buildHubAnnouncement({ nodeId: 'hub', version: null, ...roles })?.port).toBe(4443)
  })

  it('names an unusable https url as its own withdraw reason', async () => {
    const publisher = new FakePublisher()
    const sink: { message: string; meta: unknown }[] = []
    const logger: IScopedLogger = {
      debug: () => undefined,
      info: (message, extra) => void sink.push({ message, meta: extra?.meta }),
      warn: () => undefined,
      error: () => undefined,
      child: () => logger,
      withTags: () => logger,
    }
    let current = SIGN_IN_LAN
    const advertiser = new HubMdnsAdvertiser({
      publisher,
      logger,
      nodeId: 'hub',
      version: null,
      readRoles: async () => ({
        internalUrl: current,
        appConnections: [],
        publicEndpoint: null,
      }),
    })
    await advertiser.start()
    current = 'https://192.0.2.10:0'
    await advertiser.sync()
    const last = sink[sink.length - 1]
    expect(last?.message).toContain('not a usable https url')
    expect(last?.meta).toEqual({ url: 'https://192.0.2.10:0' })
  })

  it('withdraws, naming the missing https twin and the url, when there is none', async () => {
    const publisher = new FakePublisher()
    const sink: { message: string; meta: unknown }[] = []
    const logger: IScopedLogger = {
      debug: () => undefined,
      info: (message, extra) => void sink.push({ message, meta: extra?.meta }),
      warn: () => undefined,
      error: () => undefined,
      child: () => logger,
      withTags: () => logger,
    }
    let current = SIGN_IN_LAN
    const advertiser = new HubMdnsAdvertiser({
      publisher,
      logger,
      nodeId: 'hub',
      version: null,
      readRoles: async () => mdnsRolesOf(bookWithRows(current, false)),
    })
    await advertiser.start()
    current = HTTP_INTERNAL
    await advertiser.sync()
    const last = sink[sink.length - 1]
    expect(last?.message).toContain('not https and has no https twin')
    expect(last?.meta).toEqual({ url: HTTP_INTERNAL })
    expect(publisher.stops).toBe(1)
  })
})
