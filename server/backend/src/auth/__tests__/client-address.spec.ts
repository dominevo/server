import { describe, expect, it } from 'vitest'
import {
  type ClientAddressConfig,
  resolveClientAddress,
  UNKNOWN_CLIENT_GROUPS,
} from '../client-address.js'

/**
 * The presence of a forwarding header is believed from anyone (it can only take
 * a privilege away); its value only from a proxy the hub knows.
 */

function req(peer: string, headers: Record<string, string | string[]> = {}) {
  return { headers, socket: { remoteAddress: peer } }
}

function config(over: Partial<ClientAddressConfig> = {}): ClientAddressConfig {
  return { trustedProxies: [], ownAddresses: () => new Set(), ...over }
}

const HOME = config()
const PROXY = '192.168.1.66'

function direct(ip: string, limitKey = ip) {
  return { ip, peer: ip, viaProxy: false, unknownProxy: false, lanHops: true, limitKey }
}

/** A hub whose own LAN address is 192.168.1.9. */
const OWN = config({ ownAddresses: () => new Set(['192.168.1.9']) })

describe('a direct client', () => {
  it.each([
    '192.168.1.40',
    '203.0.113.7',
    '100.64.1.2',
  ])('%s is its socket peer, not via a proxy', (peer) => {
    expect(resolveClientAddress(req(peer, { 'user-agent': 'x' }), HOME)).toEqual(direct(peer))
  })

  it('an IPv6 client counts as its /64 against the limits, and is still its own address', () => {
    expect(resolveClientAddress(req('fd00::5'), HOME)).toEqual(direct('fd00::5', 'fd00:0:0:0::/64'))
  })

  it("a browser on the hub's own machine that opens its LAN address is direct", () => {
    expect(resolveClientAddress(req('192.168.1.9'), OWN)).toEqual(direct('192.168.1.9'))
  })

  it('no socket (a mesh call) has no address', () => {
    expect(resolveClientAddress({ headers: {} }, HOME)).toEqual({
      ip: null,
      peer: null,
      viaProxy: false,
      unknownProxy: false,
      lanHops: false,
      limitKey: null,
    })
  })
})

describe('through a proxy the hub knows', () => {
  it('the tunnel on loopback: the client is the X-Forwarded-For hop', () => {
    const headers = { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' }
    expect(resolveClientAddress(req('127.0.0.1', headers), HOME)).toEqual({
      ip: '203.0.113.9',
      peer: '127.0.0.1',
      viaProxy: true,
      unknownProxy: false,
      lanHops: false,
      limitKey: '203.0.113.9',
    })
  })

  it('an IPv6 client counts as its /64, whichever address of it the proxy names', () => {
    const keyOf = (ip: string) =>
      resolveClientAddress(req('127.0.0.1', { 'x-forwarded-for': ip }), HOME).limitKey
    expect(keyOf('2001:db8:0:1::7')).toBe('2001:db8:0:1::/64')
    expect(keyOf('2001:db8:0:1:9:8:7:6')).toBe('2001:db8:0:1::/64')
    expect(keyOf('2001:db8:0:2::7')).toBe('2001:db8:0:2::/64')
  })

  it("a hop on one of the hub's own addresses is not the client: the walk goes on", () => {
    const address = resolveClientAddress(
      req('127.0.0.1', { 'x-forwarded-for': '203.0.113.9, 192.168.1.9' }),
      OWN,
    )
    expect(address).toMatchObject({ ip: '203.0.113.9', viaProxy: true, unknownProxy: false })
  })

  it("SECURITY: what stands before the hub's own address never makes a limit key of its own", () => {
    const keys = new Set(
      Array.from(
        { length: 1_000 },
        (_, i) =>
          resolveClientAddress(
            req('127.0.0.1', { 'x-forwarded-for': `203.0.${i % 199}.${i % 250}, 192.168.1.9` }),
            OWN,
          ).limitKey,
      ),
    )
    expect(keys.size).toBe(UNKNOWN_CLIENT_GROUPS)
  })

  it("only the hub's own address in the chain: the client is not known", () => {
    const address = resolveClientAddress(
      req('127.0.0.1', { 'x-forwarded-for': '192.168.1.9' }),
      OWN,
    )
    expect(address).toMatchObject({ ip: '127.0.0.1', viaProxy: true })
  })

  it.each([
    ['192.168.1.5', true],
    ['10.0.0.4, 192.168.1.5', true],
    ['203.0.113.9, 192.168.1.5', false],
    ['100.64.1.2, 192.168.1.5', false],
    ['unknown, 192.168.1.5', false],
  ])('lanHops says whether every hop is a home address: %s', (chain, lanHops) => {
    const address = resolveClientAddress(req('127.0.0.1', { 'x-forwarded-for': chain }), HOME)
    expect(address).toMatchObject({ ip: '192.168.1.5', lanHops })
  })

  it('SECURITY: a tunnel provider header is not read as the address', () => {
    const address = resolveClientAddress(
      req('127.0.0.1', { 'cf-connecting-ip': '192.168.1.5', 'x-forwarded-for': '203.0.113.9' }),
      HOME,
    )
    expect(address.ip).toBe('203.0.113.9')
    const alone = resolveClientAddress(
      req('127.0.0.1', { 'cf-connecting-ip': '192.168.1.5' }),
      HOME,
    )
    expect(alone).toMatchObject({ ip: '127.0.0.1', viaProxy: true })
  })

  it('the right-most hop that is not a known proxy is the client', () => {
    const listed = config({ trustedProxies: ['192.168.1.2'] })
    const address = resolveClientAddress(
      req('192.168.1.2', { 'x-forwarded-for': '6.6.6.6, 203.0.113.5' }),
      listed,
    )
    expect(address).toMatchObject({ ip: '203.0.113.5', viaProxy: true, unknownProxy: false })
  })

  it('a chain of known proxies is walked through', () => {
    const address = resolveClientAddress(
      req('127.0.0.1', { 'x-forwarded-for': '203.0.113.5, 192.168.1.2' }),
      config({ trustedProxies: ['192.168.1.0/24'] }),
    )
    expect(address.ip).toBe('203.0.113.5')
  })

  it.each([
    ['203.0.113.8:51234', '203.0.113.8'],
    ['[2001:db8::7]:443', '2001:db8::7'],
  ])('reads a hop with a port: %s', (hop, ip) => {
    expect(resolveClientAddress(req('127.0.0.1', { 'x-forwarded-for': hop }), HOME).ip).toBe(ip)
  })

  it('SECURITY: a hop that is not an address ends the walk, it does not uncover older ones', () => {
    const address = resolveClientAddress(
      req('127.0.0.1', { 'x-forwarded-for': '192.168.1.5, unknown' }),
      HOME,
    )
    expect(address.ip).toBe('127.0.0.1')
  })

  it('a known proxy that forwards nothing is itself the client, and still a proxy', () => {
    expect(resolveClientAddress(req('::ffff:127.0.0.1'), HOME)).toEqual({
      ip: '127.0.0.1',
      peer: '127.0.0.1',
      viaProxy: true,
      unknownProxy: false,
      lanHops: true,
      limitKey: '127.0.0.1',
    })
  })
})

describe('SECURITY: a forwarding header from a peer the hub does not know', () => {
  it.each([
    ['forwarded', 'for=192.168.1.10'],
    ['x-forwarded-for', '192.168.1.10'],
    ['x-forwarded-proto', 'https'],
    ['x-forwarded-host', 'hub.example.com'],
    ['x-forwarded-prefix', '/hub'],
    ['x-real-ip', '192.168.1.10'],
    ['x-client-ip', '192.168.1.10'],
    ['true-client-ip', '192.168.1.10'],
    ['cf-connecting-ip', '192.168.1.10'],
    ['via', '1.1 proxy'],
  ])('%s: came through a proxy, origin unknown', (name, value) => {
    expect(resolveClientAddress(req(PROXY, { [name]: value }), HOME)).toMatchObject({
      ip: PROXY,
      peer: PROXY,
      viaProxy: true,
      unknownProxy: true,
    })
  })

  it("the hub's own address is not a known proxy: only loopback and the listed ones are", () => {
    const address = resolveClientAddress(
      req('192.168.1.9', { 'x-forwarded-for': '192.168.1.40' }),
      OWN,
    )
    expect(address).toMatchObject({ ip: '192.168.1.9', viaProxy: true, unknownProxy: true })
  })

  it('the address it claims is never taken, from a public peer either', () => {
    const address = resolveClientAddress(
      req('198.51.100.7', { 'x-forwarded-for': '192.168.1.10' }),
      HOME,
    )
    expect(address).toMatchObject({ ip: '198.51.100.7', viaProxy: true, unknownProxy: true })
  })
})

describe('the limit key behind a proxy the hub does not know', () => {
  const NAMES = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip']
  const keysFrom = (peer: string, n: number, headers: (i: number) => Record<string, string>) =>
    new Set(
      Array.from(
        { length: n },
        (_, i) => resolveClientAddress(req(peer, headers(i)), HOME).limitKey,
      ),
    )
  const keysOf = (n: number, headers: (i: number) => Record<string, string>) =>
    keysFrom(PROXY, n, headers)
  const keyOf = (headers: Record<string, string>) => [...keysOf(1, () => headers)][0]
  /** Another header and another value every time. */
  const invented = (i: number): Record<string, string> => {
    const value = `203.0.${i % 250}.${i % 199}`
    const name = NAMES[i % NAMES.length] ?? 'x-real-ip'
    return { [name]: name === 'forwarded' ? `for=${value}` : value }
  }

  it('a proxy on a private address: clients are shared out over its groups', () => {
    const keys = keysOf(300, (i) => ({ 'x-forwarded-for': `198.51.${i % 3}.${i % 250}` }))
    expect(keys.size).toBe(UNKNOWN_CLIENT_GROUPS)
  })

  it('one client stays in ONE group whatever it writes before the hop the proxy adds', () => {
    const keys = keysOf(200, (i) => ({ 'x-forwarded-for': `10.0.0.${i}, 203.0.113.5` }))
    expect(keys.size).toBe(1)
  })

  it('the groups belong to the peer, whichever header names the client', () => {
    expect(keysOf(4_000, invented).size).toBe(UNKNOWN_CLIENT_GROUPS)
  })

  it('only the first header present is read', () => {
    const keys = keysOf(200, (i) => ({
      'x-forwarded-for': '203.0.113.5',
      'x-real-ip': `198.51.100.${i}`,
    }))
    expect(keys.size).toBe(1)
  })

  it.each(['198.51.100.7', '2001:db8:0:1::7'])('a public peer has one key: %s', (peer) => {
    const own = resolveClientAddress(req(peer), HOME).limitKey
    expect([...keysFrom(peer, 1_000, invented)]).toEqual([own])
  })

  it('an IPv6 client is its /64', () => {
    const keys = keysOf(200, (i) => ({ 'x-forwarded-for': `2001:db8:0:1::${i.toString(16)}` }))
    expect(keys.size).toBe(1)
    expect(keyOf({ 'x-forwarded-for': '2001:db8:0:1:9:8:7:6' })).toBe([...keys][0])
  })

  it('a proxy that names no client has one key, its own', () => {
    expect(keyOf({ 'x-forwarded-proto': 'https' })).toBe(PROXY)
  })

  it('never equals the key of a direct client on the same address', () => {
    expect(keyOf({ 'x-forwarded-for': PROXY })).not.toBe(PROXY)
  })
})
