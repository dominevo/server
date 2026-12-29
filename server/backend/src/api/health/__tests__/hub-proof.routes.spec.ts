/** `GET /api/hub-proof` and `GET /api/hub-identity` (D1313): who gets a proof, for which address, and who does not. */
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import type { HubIdentity, HubIdentityState } from '@dominevo/server/system'
import {
  type HubAddressBook,
  type HubProof,
  HubProofRefusalSchema,
  HubProofSchema,
  HubPublicIdentitySchema,
  hubProofText,
  hubProofViaFits,
} from '@dominevo/types'
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAuthNetworkPolicy } from '../../../auth/auth-network-policy.js'
import { createHubArrivals, type HubArrivals, type HubPlaces } from '../hub-arrivals.js'
import { type HubProofRouteDeps, registerHubProofRoutes } from '../hub-proof.routes.js'
import { reachOfOwnAddress } from '../hub-proof-judge.js'

const NONCE = Buffer.alloc(32, 7).toString('base64url')
const NOW = 1_798_761_600_000

const HOME = 'http://192.168.10.20:4480'
const HOME_NAME = 'https://hub.local:4443'
const LISTENER_NAME = 'https://hub.home.example.net:4443'
const MESH = 'http://100.64.10.20:4480'
const MESH_NAME = 'https://hub.tail-abc.ts.net'
const MESH_V6 = 'https://[fd7a:115c:a1e0::20]:4443'
const TUNNEL = 'https://hub.example.com'
const CUSTOM = 'https://cams.example.org:8443'
const CUSTOM_HTTP = 'http://cams.example.org:8080'
const TUNNEL_HTTP = 'http://hub.example.com'
const DOTTED = 'https://hub.local.:4443'
const PUBLIC_V4 = 'https://203.0.113.20:4443'
const PUBLIC_V4_HTTP = 'http://203.0.113.20:4480'
const PUBLIC_V6 = 'https://[2001:db8::20]:4443'
const PUBLIC_V6_HTTP = 'http://[2001:db8::20]:4480'

type Row = HubAddressBook['rows'][number]

function row(baseUrl: string, kind: Row['kind'], interfaceKind: Row['interfaceKind']): Row {
  return {
    label: baseUrl,
    baseUrl,
    kind,
    interfaceKind,
    plausible: true,
    plausibleReason: '',
    priority: 1,
    detected: kind !== 'custom',
    custom: kind === 'custom',
    flags: [],
    inUse: [],
    eligible: [],
  }
}

const NONE = { resolved: null, source: 'none' as const, flagged: null }

function book(rows: readonly Row[], extra: Partial<HubAddressBook> = {}): HubAddressBook {
  return {
    rows,
    roles: {
      appConnections: { resolved: [], source: 'none', flagged: [] },
      notificationTaps: NONE,
      internal: NONE,
      publicEndpoint: NONE,
    },
    appLinkHub: null,
    ...extra,
  }
}

const BOOK = book(
  [
    row(HOME, 'lan-ipv4', 'lan'),
    row(HOME_NAME, 'custom', 'other'),
    row(MESH, 'public', 'vpn'),
    row(MESH_NAME, 'public', 'vpn'),
    row(MESH_V6, 'custom', 'other'),
    row(TUNNEL, 'public', 'public'),
    row(CUSTOM, 'custom', 'other'),
    row(CUSTOM_HTTP, 'custom', 'other'),
    row(TUNNEL_HTTP, 'public', 'public'),
    row(DOTTED, 'custom', 'other'),
    row(PUBLIC_V4, 'custom', 'other'),
    row(PUBLIC_V4_HTTP, 'custom', 'other'),
    row(PUBLIC_V6, 'custom', 'other'),
    row(PUBLIC_V6_HTTP, 'custom', 'other'),
    row('http://127.0.0.1:4480', 'loopback', 'loopback'),
    row('https://viewer.dominevo.app', 'app-link', 'public'),
  ],
  { listenerOrigins: [HOME, LISTENER_NAME] },
)

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const spki = publicKey.export({ type: 'spki', format: 'der' })
const fingerprint = createHash('sha256').update(spki).digest('hex')
const identity: HubIdentity = {
  keyId: fingerprint.slice(0, 16),
  fingerprint,
  publicKeySpki: spki.toString('base64url'),
  retired: ['00112233aabbccdd'],
  sign: (text) =>
    sign('sha256', Buffer.from(text), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString(
      'base64url',
    ),
}

const opened: FastifyInstance[] = []
const watching: HubArrivals[] = []
afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()))
  for (const arrivals of watching.splice(0)) arrivals.stop()
})

interface Over extends Partial<HubProofRouteDeps> {
  readonly readPlaces?: () => Promise<HubPlaces>
}

function hub({ readPlaces, ...over }: Over = {}) {
  const app = Fastify()
  opened.push(app)
  const readBook = vi.fn(async (): Promise<HubAddressBook | null> => BOOK)
  const logger = { debug: vi.fn(), warn: vi.fn() }
  const network = createAuthNetworkPolicy(
    (key) => (key === 'auth.trustedProxies' ? ['192.168.10.5/32'] : undefined),
    { ownAddresses: () => new Set(['192.168.10.20']) },
  )
  const arrivals = createHubArrivals({
    readPlaces: readPlaces ?? (async () => PLACES),
    network,
    logger,
  })
  watching.push(arrivals)
  const { readBookAhead } = registerHubProofRoutes(app, {
    identity: (): HubIdentityState => ({ state: 'ready', identity }),
    readBook,
    isReady: () => true,
    network,
    arrivals,
    logger,
    now: () => NOW,
    monotonic: () => 0,
    ...over,
  })
  return { app, readBook, logger, arrivals, readBookAhead }
}

interface Caller {
  readonly from: string
  readonly headers?: Record<string, string>
}
const LAN: Caller = { from: '192.168.10.31' }
const VPN: Caller = { from: '100.64.10.31' }
const VPN_V6: Caller = { from: 'fd7a:115c:a1e0::31' }
const INTERNET: Caller = { from: '203.0.113.7' }
const TUNNELLED: Caller = { from: '127.0.0.1', headers: { 'x-forwarded-for': '203.0.113.7' } }
const TUNNELLED_HOME: Caller = {
  from: '127.0.0.1',
  headers: { 'x-forwarded-for': '192.168.10.31' },
}
const LISTED_PROXY: Caller = {
  from: '192.168.10.5',
  headers: { 'x-forwarded-for': '192.168.10.31' },
}
const UNLISTED_PROXY: Caller = {
  from: '192.168.10.6',
  headers: { 'x-forwarded-for': '192.168.10.31' },
}
const UNTOLD: Caller = { from: '127.0.0.1' }
const LAN_V6: Caller = { from: 'fd00:1234::31' }
/** Who dials from an address of the hub itself, or from its default gateway, stands for others. */
const OWN: Caller = { from: '192.168.10.20' }
const OWN_MESH: Caller = { from: '100.64.10.20' }
const GATEWAY: Caller = { from: '192.168.10.1' }
const GATEWAY_V6: Caller = { from: 'fe80::1' }
const PLACES: HubPlaces = {
  own: new Set([OWN.from, OWN_MESH.from]),
  gateways: new Set([GATEWAY.from, GATEWAY_V6.from]),
}

function ask(
  app: FastifyInstance,
  caller: Caller,
  o: string,
  n: string = NONCE,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'GET',
    url: '/api/hub-proof',
    query: { n, o },
    remoteAddress: caller.from,
    headers: caller.headers ?? {},
  })
}

function refusalOf(res: LightMyRequestResponse): readonly [number, string] {
  expect(res.headers['cache-control']).toBe('no-store')
  return [res.statusCode, HubProofRefusalSchema.strict().parse(res.json()).error]
}

function holds(proof: HubProof, asked: { readonly origin: string; readonly nonce: string }) {
  const key = createPublicKey({ key: spki, type: 'spki', format: 'der' })
  const text = hubProofText({ ...asked, keyId: proof.keyId, ts: proof.ts, via: proof.via })
  return verify(
    'sha256',
    Buffer.from(text),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(proof.sig, 'base64url'),
  )
}

describe('GET /api/hub-proof', () => {
  it('answers a proof that holds for the origin and the nonce that were asked, and says no more', async () => {
    const res = await ask(hub().app, LAN, HOME)
    expect(res.statusCode).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    const proof = HubProofSchema.strict().parse(res.json())
    expect(proof).toMatchObject({ v: 1, keyId: identity.keyId, alg: 'ES256', ts: NOW, via: 'lan' })
    expect(holds(proof, { origin: HOME, nonce: NONCE })).toBe(true)
    expect(holds(proof, { origin: MESH, nonce: NONCE })).toBe(false)
    expect(holds(proof, { origin: HOME, nonce: 'A'.repeat(43) })).toBe(false)
    expect(holds({ ...proof, via: 'vpn' }, { origin: HOME, nonce: NONCE })).toBe(false)
    expect(holds({ ...proof, ts: NOW + 1 }, { origin: HOME, nonce: NONCE })).toBe(false)
  })

  it.each<readonly [string, Caller, string, string]>([
    ['home, from home', LAN, HOME, 'lan'],
    ['a home name, from home', LAN, HOME_NAME, 'lan'],
    ['a name only the listeners have, from home', LAN, LISTENER_NAME, 'lan'],
    ['mesh, from the mesh', VPN, MESH, 'vpn'],
    ['mesh, from home', LAN, MESH, 'lan'],
    ['mesh over IPv6, from the mesh', VPN_V6, MESH_V6, 'vpn'],
    ['mesh over IPv6, from home', LAN, MESH_V6, 'lan'],
    ['a mesh name, from the mesh', VPN, MESH_NAME, 'vpn'],
    ['public, from the internet', INTERNET, CUSTOM, 'other'],
    ['public, through the tunnel', TUNNELLED, TUNNEL, 'proxy'],
    ['public, through an unlisted proxy', UNLISTED_PROXY, CUSTOM, 'proxy'],
    ['public, from home', LAN, TUNNEL, 'lan'],
    ['public, from the mesh', VPN, TUNNEL, 'vpn'],
    ['home, from home over IPv6', LAN_V6, HOME, 'lan'],
    ['a public IPv4 address over https, from the internet', INTERNET, PUBLIC_V4, 'other'],
    ['a public IPv6 address over https, from the internet', INTERNET, PUBLIC_V6, 'other'],
    ['public, from the gateway', GATEWAY, CUSTOM, 'other'],
    ['public, from an address of the hub', OWN, CUSTOM, 'other'],
  ])('signs for %s', async (_name, caller, origin, via) => {
    const res = await ask(hub().app, caller, origin)
    expect(res.statusCode).toBe(200)
    const proof = HubProofSchema.parse(res.json())
    expect(proof.via).toBe(via)
    expect(holds(proof, { origin, nonce: NONCE })).toBe(true)
    expect(hubProofViaFits(origin, proof.via)).toBe(true)
  })

  it.each<readonly [string, Caller, string]>([
    ['home, from the mesh', VPN, HOME],
    ['home, from the internet', INTERNET, HOME],
    ['home, through the tunnel', TUNNELLED, HOME],
    ['home, through the tunnel, for a caller it calls one at home', TUNNELLED_HOME, HOME],
    ['home, through a listed proxy, for a caller at home', LISTED_PROXY, HOME],
    ['home, through an unlisted proxy', UNLISTED_PROXY, HOME],
    ['a home name, through the tunnel', TUNNELLED, HOME_NAME],
    ['a name only the listeners have, through the tunnel', TUNNELLED, LISTENER_NAME],
    ['mesh, from the internet', INTERNET, MESH],
    ['mesh, through the tunnel', TUNNELLED, MESH],
    ['mesh over IPv6, through the tunnel', TUNNELLED, MESH_V6],
    ['a mesh name, through the tunnel', TUNNELLED, MESH_NAME],
    ['a name over plain http, through the tunnel', TUNNELLED, CUSTOM_HTTP],
    ['a name over plain http, from the internet', INTERNET, CUSTOM_HTTP],
    ['a name of the tunnel over plain http, through the tunnel', TUNNELLED, TUNNEL_HTTP],
    ['a public IPv4 address over plain http, from the internet', INTERNET, PUBLIC_V4_HTTP],
    ['a public IPv6 address over plain http, from the internet', INTERNET, PUBLIC_V6_HTTP],
    ['a public IPv4 address over plain http, through a proxy', UNLISTED_PROXY, PUBLIC_V4_HTTP],
    ['a public IPv6 address over plain http, through a proxy', UNLISTED_PROXY, PUBLIC_V6_HTTP],
    ['a local-only name with a dot at its end, from the internet', INTERNET, DOTTED],
    ['home, from the gateway', GATEWAY, HOME],
    ['home, from the gateway over IPv6', GATEWAY_V6, HOME],
    ['mesh, from the gateway', GATEWAY, MESH],
    ['home, from an address of the hub', OWN, HOME],
    ['mesh, from an address of the hub on the mesh', OWN_MESH, MESH],
  ])('does not sign for %s', async (_name, caller, origin) => {
    expect(refusalOf(await ask(hub().app, caller, origin))).toEqual([403, 'wrong-way-in'])
  })

  it.each([HOME, MESH, TUNNEL])('refuses a caller it cannot place, for %s too', async (origin) => {
    const { app, readBook } = hub()
    expect(refusalOf(await ask(app, UNTOLD, origin))).toEqual([403, 'wrong-way-in'])
    expect(readBook).not.toHaveBeenCalled()
  })

  it('places nobody near while the gateway of the hub is not known', async () => {
    const { app } = hub({ readPlaces: () => new Promise(() => undefined) })
    expect(refusalOf(await ask(app, LAN, HOME))).toEqual([403, 'wrong-way-in'])
    expect(refusalOf(await ask(app, VPN, MESH))).toEqual([403, 'wrong-way-in'])
    expect((await ask(app, INTERNET, CUSTOM)).statusCode).toBe(200)
  })

  it.each([
    'http://192.168.10.21:4480',
    'https://192.168.10.20:4480',
    'http://192.168.10.20:4481',
    'https://other.example.com',
    'http://127.0.0.1:4480',
    'https://viewer.dominevo.app',
  ])('tells a caller at home that %s is not its address', async (origin) => {
    expect(refusalOf(await ask(hub().app, LAN, origin))).toEqual([400, 'not-my-address'])
  })

  it('a caller elsewhere gets one answer for an address the hub has and for one it has not', async () => {
    const { app } = hub()
    for (const caller of [VPN, INTERNET, TUNNELLED, UNLISTED_PROXY]) {
      const has = await ask(app, caller, HOME)
      const hasNot = await ask(app, caller, 'http://192.168.10.21:4480')
      expect(refusalOf(has)).toEqual([403, 'wrong-way-in'])
      expect(hasNot.statusCode).toBe(has.statusCode)
      expect(hasNot.body).toBe(has.body)
    }
  })

  it.each([
    '',
    `?o=${encodeURIComponent(HOME)}`,
    `?n=${NONCE}`,
    `?n=short&o=${encodeURIComponent(HOME)}`,
    `?n=${NONCE}&o=${encodeURIComponent(`${HOME}/`)}`,
    `?n=${NONCE}&o=${encodeURIComponent('HTTP://192.168.10.20:4480')}`,
    `?n=${NONCE}&n=${NONCE}&o=${encodeURIComponent(HOME)}`,
    `?n=${NONCE}&o=${encodeURIComponent(HOME)}&o=${encodeURIComponent(MESH)}`,
    `?n=${NONCE}&o=${encodeURIComponent(`${HOME}\nx`)}`,
  ])('refuses the query %j', async (query) => {
    const { app, readBook } = hub()
    const res = await app.inject({ url: `/api/hub-proof${query}`, remoteAddress: LAN.from })
    expect(refusalOf(res)).toEqual([400, 'bad-request'])
    expect(readBook).not.toHaveBeenCalled()
  })

  it('has no proof while the hub starts, while it does not know its addresses, and without its key', async () => {
    const starting = hub({ isReady: () => false }).app
    expect(refusalOf(await ask(starting, LAN, HOME))).toEqual([503, 'not-ready'])
    const noBook = hub({ readBook: async () => null }).app
    expect(refusalOf(await ask(noBook, LAN, HOME))).toEqual([503, 'not-ready'])
    const failing = hub({
      readBook: async () => {
        throw new Error('down')
      },
    })
    expect(refusalOf(await ask(failing.app, LAN, HOME))).toEqual([503, 'not-ready'])
    expect(failing.logger.warn).toHaveBeenCalled()
    const locked = hub({ identity: () => ({ state: 'unavailable', reason: 'wrong-key' }) }).app
    const res = await ask(locked, LAN, HOME)
    expect(refusalOf(res)).toEqual([503, 'identity-unavailable'])
    expect(res.body).not.toContain('wrong-key')
  })

  it('counts every request of one client, and only its own', async () => {
    const { app } = hub()
    for (let i = 0; i < 15; i++) {
      expect((await ask(app, LAN, HOME)).statusCode).toBe(200)
      expect((await ask(app, LAN, HOME, 'short')).statusCode).toBe(400)
    }
    const over = await ask(app, LAN, HOME)
    expect(refusalOf(over)).toEqual([429, 'rate-limited'])
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0)
    expect((await ask(app, { from: '192.168.10.32' }, HOME)).statusCode).toBe(200)
  })

  it('counts each IPv6 address at home for itself, and a network elsewhere as one', async () => {
    const { app } = hub()
    const statusOf = async (from: string, origin: string): Promise<number> =>
      (await ask(app, { from }, origin)).statusCode
    for (let i = 0; i < 31; i++) {
      expect(await statusOf(`fd00:1234::${(i + 0x100).toString(16)}`, HOME)).toBe(200)
      expect(await statusOf('2001:db8:1::31', CUSTOM)).toBe(i < 30 ? 200 : 429)
    }
    expect(await statusOf('2001:db8:1::32', CUSTOM)).toBe(429)
    for (let i = 0; i < 30; i++) await statusOf('fd00:1234::31', HOME)
    expect(await statusOf('fd00:1234::31', HOME)).toBe(429)
  })

  it('gives the clients behind one gateway a larger count together', async () => {
    const { app } = hub()
    for (const caller of [GATEWAY, OWN]) {
      const statuses: number[] = []
      for (let i = 0; i < 601; i++) statuses.push((await ask(app, caller, CUSTOM)).statusCode)
      expect(statuses.slice(0, 600).every((status) => status === 200)).toBe(true)
      expect(statuses[600]).toBe(429)
    }
  })

  it('counts by a clock that only goes forward, and tells the time of the other', async () => {
    const clock = { wall: NOW, monotonic: 0 }
    const { app } = hub({ now: () => clock.wall, monotonic: () => clock.monotonic })
    for (let i = 0; i < 31; i++) await ask(app, LAN, HOME)
    expect((await ask(app, LAN, HOME)).statusCode).toBe(429)
    clock.wall -= 3_600_000
    clock.monotonic += 10_000
    const res = await ask(app, LAN, HOME)
    expect(res.statusCode).toBe(200)
    expect(HubProofSchema.parse(res.json()).ts).toBe(NOW - 3_600_000)
  })

  it('signs a bounded number a second for everybody at home', async () => {
    const { app } = hub()
    const statuses: number[] = []
    for (let i = 0; i < 2_001; i++) {
      const from = `10.0.${Math.floor(i / 200)}.${(i % 200) + 1}`
      statuses.push((await ask(app, { from }, HOME)).statusCode)
    }
    expect(statuses.slice(0, 2_000).every((status) => status === 200)).toBe(true)
    expect(statuses[2_000]).toBe(429)
  })

  it('signs a bounded number a second for everybody elsewhere, and home has a count of its own', async () => {
    const { app } = hub()
    const statuses: number[] = []
    for (let i = 0; i < 2_001; i++) {
      const from = `203.0.${Math.floor(i / 200)}.${(i % 200) + 1}`
      statuses.push((await ask(app, { from }, CUSTOM)).statusCode)
    }
    expect(statuses.slice(0, 2_000).every((status) => status === 200)).toBe(true)
    expect(statuses[2_000]).toBe(429)
    expect((await ask(app, LAN, HOME)).statusCode).toBe(200)
  })

  it('reads the addresses once for requests that come together, and again after a moment', async () => {
    let now = 0
    const { app, readBook } = hub({ monotonic: () => now })
    await Promise.all([ask(app, LAN, HOME), ask(app, LAN, MESH), ask(app, VPN, MESH)])
    expect(readBook).toHaveBeenCalledTimes(1)
    now += 2_000
    await ask(app, LAN, HOME)
    expect(readBook).toHaveBeenCalledTimes(2)
  })

  it('proves an address from the book at hand, and reads the next one behind', async () => {
    let now = 0
    const { app, readBook } = hub({ monotonic: () => now })
    await ask(app, LAN, HOME)
    readBook.mockReturnValue(new Promise(() => undefined))
    now = 59_999
    expect((await ask(app, LAN, HOME)).statusCode).toBe(200)
    expect(readBook).toHaveBeenCalledTimes(2)
  })

  it('proves nothing from a book of its greatest age: it waits for the next', async () => {
    let now = 0
    const { app, readBook } = hub({ monotonic: () => now })
    await ask(app, LAN, HOME)
    readBook.mockResolvedValue(book([]))
    now = 60_000
    expect(refusalOf(await ask(app, LAN, HOME))).toEqual([400, 'not-my-address'])
  })

  it('the first caller finds the book that was read ahead', async () => {
    const { app, readBook, readBookAhead } = hub()
    readBookAhead()
    expect(readBook).toHaveBeenCalledTimes(1)
    expect((await ask(app, LAN, HOME)).statusCode).toBe(200)
    expect(readBook).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['at home', LAN, 'http://192.168.10.77:4480'],
    ['elsewhere', INTERNET, 'https://new.example.com'],
  ])('a caller %s gets a proof for an address the hub has since the last read', async (_name, caller, origin) => {
    let now = 0
    const { app, readBook } = hub({ monotonic: () => now })
    await ask(app, LAN, HOME)
    readBook.mockResolvedValue(book([row(origin, 'custom', 'other')]))
    now = 2_000
    expect((await ask(app, caller, origin)).statusCode).toBe(200)
  })

  it('says of no address that it is not its own when the book could not be read again', async () => {
    let now = 0
    const { app, readBook } = hub({ monotonic: () => now })
    await ask(app, LAN, HOME)
    readBook.mockRejectedValue(new Error('down'))
    now = 2_000
    const foreign = 'http://192.168.10.21:4480'
    expect(refusalOf(await ask(app, LAN, foreign))).toEqual([503, 'not-ready'])
    expect((await ask(app, LAN, HOME)).statusCode).toBe(200)
    for (const caller of [VPN, INTERNET, TUNNELLED]) {
      const has = await ask(app, caller, HOME)
      const hasNot = await ask(app, caller, foreign)
      expect(refusalOf(has)).toEqual([503, 'not-ready'])
      expect(hasNot.body).toBe(has.body)
    }
  })
})

it('a dot at the end of a local-only name changes nothing', () => {
  expect(reachOfOwnAddress(BOOK, DOTTED)).toBe('home')
  expect(reachOfOwnAddress(BOOK, HOME_NAME)).toBe('home')
})

describe('GET /api/hub-identity', () => {
  const get = (app: FastifyInstance, caller: Caller): Promise<LightMyRequestResponse> =>
    app.inject({
      url: '/api/hub-identity',
      remoteAddress: caller.from,
      headers: caller.headers ?? {},
    })

  it('answers a caller at home the public key and the ids of the keys before it, and no more', async () => {
    const res = await get(hub().app, LAN)
    expect(res.statusCode).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(HubPublicIdentitySchema.strict().parse(res.json())).toEqual({
      v: 1,
      keyId: identity.keyId,
      alg: 'ES256',
      publicKeySpki: identity.publicKeySpki,
      retired: [{ keyId: '00112233aabbccdd' }],
    })
  })

  it.each([
    ['the mesh', VPN, true],
    ['the internet', INTERNET, false],
    ['the tunnel', TUNNELLED, false],
    ['an unlisted proxy', UNLISTED_PROXY, false],
    ['the gateway', GATEWAY, false],
    ['a place it cannot tell', UNTOLD, false],
  ])('a caller from %s hears of the earlier keys or not', async (_name, caller, told) => {
    const answer: unknown = (await get(hub().app, caller)).json()
    const { retired, ...key } = HubPublicIdentitySchema.strict().parse(answer)
    expect(key).toMatchObject({ keyId: identity.keyId, publicKeySpki: identity.publicKeySpki })
    expect(retired !== undefined).toBe(told)
  })

  it('does not say how calls from home arrive', async () => {
    const { app, arrivals } = hub()
    const res = await get(app, GATEWAY)
    expect(arrivals.homeThroughGateway()).toBe(true)
    expect(res.body).not.toMatch(/gateway/i)
    HubPublicIdentitySchema.strict().parse(res.json())
  })

  it('has nothing to say without a key, and does not say why', async () => {
    const { app } = hub({ identity: () => ({ state: 'unavailable', reason: 'wrong-key' }) })
    expect(refusalOf(await get(app, LAN))).toEqual([503, 'identity-unavailable'])
  })

  it('is limited per client', async () => {
    const { app } = hub()
    for (let i = 0; i < 30; i++) expect((await get(app, LAN)).statusCode).toBe(200)
    expect(refusalOf(await get(app, LAN))).toEqual([429, 'rate-limited'])
  })
})
