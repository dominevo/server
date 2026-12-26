import { describe, expect, it } from 'vitest'
import { createAuthNetworkPolicy, TRUSTED_NETWORKS_KEY } from '../auth-network-policy.js'
import { createFactorsOwed } from '../second-factors-owed.js'
import { sessionHarness } from './session-test-harness.js'

/**
 * Test boundary: the registry is a structural fake (as in the other auth specs), hence `as never`.
 *
 * The factors a login owes, shared by `auth.login` and the hub sign-in page.
 * Parity with the router's old closure: a trusted DIRECT network skips (and
 * audits), anything else - an untrusted network, a proxied request, an address
 * that cannot be resolved, an audit that cannot be written - keeps the factor.
 */

function setup(trusted: readonly string[]) {
  const h = sessionHarness([
    { id: 'u-alice', username: 'alice', isAdmin: false, password: 'pw-alice-1' },
  ])
  Object.assign(h.userManagement, {
    getTotpStatus: async () => ({ enabled: true, confirmedAt: 1 }),
  })
  const network = createAuthNetworkPolicy((key) =>
    key === TRUSTED_NETWORKS_KEY ? trusted : undefined,
  )
  const owed = createFactorsOwed({ registry: h.registry as never, moleculer: null, network })
  return { ...h, owed }
}

const from = (peer: string, headers: Record<string, string> = {}) => ({
  headers,
  socket: { remoteAddress: peer },
})

describe('createFactorsOwed', () => {
  it('asks the factor from an untrusted network and audits nothing', async () => {
    const h = setup(['192.168.1.0/24'])
    expect(await h.owed('u-alice', 'password', from('203.0.113.9'))).toEqual(['totp'])
    expect(await h.auditLog.list()).toHaveLength(0)
  })

  it('skips it from the trusted network, and audits the skip', async () => {
    const h = setup(['192.168.1.0/24'])
    expect(await h.owed('u-alice', 'password', from('192.168.1.40'))).toEqual([])
    expect(await h.auditLog.list()).toMatchObject([
      {
        action: 'second-factor-skipped',
        userId: 'u-alice',
        ip: '192.168.1.40',
        detail: { method: 'password', factors: 'totp' },
      },
    ])
  })

  it('never skips through a proxy, even when the forwarded client is trusted', async () => {
    const h = setup(['192.168.1.0/24'])
    const viaTunnel = from('127.0.0.1', { 'x-forwarded-for': '192.168.1.40' })
    expect(await h.owed('u-alice', 'password', viaTunnel)).toEqual(['totp'])
  })

  it('never skips through a proxy on the trusted network that the hub does not know', async () => {
    const h = setup(['10.77.0.0/16'])
    const viaOwnProxy = from('10.77.0.2', { 'x-forwarded-for': '10.77.0.40' })
    expect(await h.owed('u-alice', 'password', viaOwnProxy)).toEqual(['totp'])
    expect(await h.auditLog.list()).toHaveLength(0)
    // The same address without a forwarding header is a direct client, as before.
    expect(await h.owed('u-alice', 'password', from('10.77.0.2'))).toEqual([])
  })

  it('keeps the factor when the client address cannot be determined', async () => {
    const h = setup(['192.168.1.0/24'])
    expect(await h.owed('u-alice', 'password', undefined)).toEqual(['totp'])
    expect(await h.owed('u-alice', 'password', { headers: {} })).toEqual(['totp'])
    expect(await h.auditLog.list()).toHaveLength(0)
  })

  it('keeps the factor when the skip cannot be audited', async () => {
    const h = setup(['192.168.1.0/24'])
    const bare = {
      getSingleton: (name: string) =>
        name === 'user-management' ? { getTotpStatus: async () => ({ enabled: true }) } : null,
      getCollection: () => [],
    }
    const owed = createFactorsOwed({
      registry: bare as never,
      moleculer: null,
      network: createAuthNetworkPolicy((key) =>
        key === TRUSTED_NETWORKS_KEY ? ['192.168.1.0/24'] : undefined,
      ),
    })
    expect(await owed('u-alice', 'password', from('192.168.1.40'))).toEqual(['totp'])
    expect(await h.auditLog.list()).toHaveLength(0)
  })
})
