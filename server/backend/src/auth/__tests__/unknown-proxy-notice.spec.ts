import { describe, expect, it, vi } from 'vitest'
import { createAuthNetworkPolicy, TRUSTED_PROXIES_KEY } from '../auth-network-policy.js'
import { createUnknownProxyNotice, MAX_NOTICED_PEERS } from '../unknown-proxy-notice.js'

function setup(trustedProxies: readonly string[] = []) {
  const warn = vi.fn()
  const own = () => new Set(['192.168.1.9'])
  const policy = createAuthNetworkPolicy(
    (key) => (key === TRUSTED_PROXIES_KEY ? trustedProxies : undefined),
    { onUnknownProxy: createUnknownProxyNotice({ warn }, own), ownAddresses: own },
  )
  const from = (peer: string, headers: Record<string, string> = {}) =>
    policy.clientAddress({ headers, socket: { remoteAddress: peer } })
  return { warn, from }
}

const XFF = { 'x-forwarded-for': '203.0.113.5' }

describe('the notice about a proxy the hub does not know', () => {
  it('is written once per peer, and names the peer and the setting', () => {
    const { warn, from } = setup()
    from('192.168.1.2', XFF)
    from('192.168.1.2', XFF)
    from('192.168.1.3', XFF)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[0]?.[0]).toContain('add it to "Trusted reverse proxies"')
    expect(warn.mock.calls[0]?.[0]).toContain(
      'Do not add it if devices that connect directly show the same address',
    )
    expect(warn.mock.calls[0]?.[1]).toEqual({
      meta: { peer: '192.168.1.2', setting: 'auth.trustedProxies' },
    })
  })

  it("on the hub's own address it asks to update the tunnel addon, not to list the address", () => {
    const { warn, from } = setup()
    from('192.168.1.9', XFF)
    from('192.168.1.9', XFF)
    expect(warn).toHaveBeenCalledTimes(1)
    const [message, extra] = warn.mock.calls[0] ?? []
    expect(message).toContain("192.168.1.9 is one of this hub's own addresses")
    expect(message).toContain('Update the tunnel addon')
    expect(message).toContain('Do not add this address to "Trusted reverse proxies"')
    expect(message).not.toContain('is your own reverse proxy, add it')
    expect(extra).toEqual({ meta: { peer: '192.168.1.9' } })
  })

  it('says nothing for a direct client, the tunnel or a listed proxy', () => {
    const { warn, from } = setup(['192.168.1.2'])
    from('192.168.1.40')
    from('127.0.0.1', XFF)
    from('192.168.1.2', XFF)
    expect(warn).not.toHaveBeenCalled()
  })

  it('is bounded, and strangers do not use up the line about a proxy at home', () => {
    const { warn, from } = setup()
    for (let i = 0; i < 200; i += 1) from(`203.0.113.${i}`, XFF)
    expect(warn).toHaveBeenCalledTimes(MAX_NOTICED_PEERS + 1)
    from('192.168.1.2', XFF)
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('192.168.1.2'), expect.anything())
  })
})
