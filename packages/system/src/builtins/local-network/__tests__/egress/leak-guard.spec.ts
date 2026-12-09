import * as http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_ECHO_URLS,
  agreedIp,
  evaluateLeak,
  lookupIp,
  nextVerdict,
} from '../../egress/leak-guard.js'
import { directUpstream } from '../../egress/upstreams.js'

const servers: http.Server[] = []

async function echo(status: number, body: string): Promise<string> {
  const server = http.createServer((_req, res) => {
    res.statusCode = status
    res.end(body)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  if (addr === null || typeof addr === 'string') throw new Error('no address')
  return `http://127.0.0.1:${addr.port}/`
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))))
})

describe('lookupIp', () => {
  it('reads the address an echo service answers', async () => {
    expect(await lookupIp(directUpstream, await echo(200, '203.0.113.5\n'))).toBe('203.0.113.5')
  })

  it('gives null, never a stale or guessed value, when the lookup fails in any way', async () => {
    expect(await lookupIp(directUpstream, await echo(500, '203.0.113.5'))).toBeNull()
    expect(
      await lookupIp(directUpstream, await echo(200, '<html>not an address</html>')),
    ).toBeNull()
    expect(await lookupIp(directUpstream, 'http://127.0.0.1:1/')).toBeNull()
    expect(await lookupIp(directUpstream, 'not a url')).toBeNull()
  })
})

describe('agreedIp', () => {
  it('needs both echo services to give the same address', async () => {
    const a = await echo(200, '203.0.113.5')
    const b = await echo(200, '203.0.113.5')
    expect(await agreedIp(directUpstream, [a, b])).toBe('203.0.113.5')
  })

  it('is null when they disagree or one of them fails', async () => {
    const a = await echo(200, '203.0.113.5')
    expect(await agreedIp(directUpstream, [a, await echo(200, '203.0.113.9')])).toBeNull()
    expect(await agreedIp(directUpstream, [a, await echo(503, 'down')])).toBeNull()
  })
})

describe('why a lookup gave nothing', () => {
  it('names the services and their families when an IPv4 and an IPv6 answer meet', async () => {
    const reasons: string[] = []
    const a = await echo(200, '203.0.113.5')
    const b = await echo(200, '2001:db8::1')
    expect(await agreedIp(directUpstream, [a, b], undefined, (r) => reasons.push(r))).toBeNull()
    expect(reasons.join('\n')).toMatch(/disagree.*203\.0\.113\.5 \(IPv4\).*2001:db8::1 \(IPv6\)/)
  })

  it('names the URL and the error of a failed service', async () => {
    const reasons: string[] = []
    await lookupIp(directUpstream, 'http://127.0.0.1:1/', 1000, (r) => reasons.push(r))
    await lookupIp(directUpstream, await echo(503, 'down'), 1000, (r) => reasons.push(r))
    expect(reasons[0]).toContain('http://127.0.0.1:1/')
    expect(reasons[1]).toContain('503')
  })
})

describe('DEFAULT_ECHO_URLS', () => {
  it('are IPv4-only services, so a dual-stack node gets one family from both', () => {
    const hosts = DEFAULT_ECHO_URLS.map((u) => new URL(u).hostname)
    expect(hosts).toEqual(['api.ipify.org', 'ipv4.icanhazip.com'])
  })
})

describe('leak verdict', () => {
  it('compares the exit with the direct address', () => {
    expect(evaluateLeak({ exitIp: '1.1.1.1', directIp: '1.1.1.1' })).toBe('leak')
    expect(evaluateLeak({ exitIp: '2.2.2.2', directIp: '1.1.1.1' })).toBe('ok')
    expect(evaluateLeak({ exitIp: null, directIp: '1.1.1.1' })).toBe('unknown')
    expect(evaluateLeak({ exitIp: '2.2.2.2', directIp: null })).toBe('unknown')
  })

  it('an unknown check never changes the previous verdict', () => {
    expect(nextVerdict('ok', 'unknown')).toBe('ok')
    expect(nextVerdict('leak', 'unknown')).toBe('leak')
    expect(nextVerdict('unknown', 'unknown')).toBe('unknown')
    expect(nextVerdict('ok', 'leak')).toBe('leak')
    expect(nextVerdict('leak', 'ok')).toBe('ok')
  })
})
