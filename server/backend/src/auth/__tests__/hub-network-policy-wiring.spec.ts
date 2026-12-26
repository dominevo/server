import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bindHubNetworkPolicy,
  createAuthNetworkPolicy,
  DEFAULT_AUTH_NETWORK_POLICY,
  hubNetworkPolicy,
  TRUSTED_PROXIES_KEY,
} from '../auth-network-policy.js'

/**
 * The readers that are not handed a policy (audit, censuses, node streams, the
 * WebRTC classification) answer from the bound one, so a hub that does not bind
 * its own would ignore the operator's list of proxies there.
 */
describe('the policy of the hub', () => {
  afterEach(() => bindHubNetworkPolicy(DEFAULT_AUTH_NETWORK_POLICY))

  it('once bound, the operator list of proxies applies to every reader', () => {
    const request = {
      headers: { 'x-forwarded-for': '203.0.113.5' },
      socket: { remoteAddress: '192.168.1.2' },
    }
    expect(hubNetworkPolicy().clientAddress(request).ip).toBe('192.168.1.2')
    bindHubNetworkPolicy(
      createAuthNetworkPolicy((key) => (key === TRUSTED_PROXIES_KEY ? ['192.168.1.2'] : undefined)),
    )
    expect(hubNetworkPolicy().clientAddress(request).ip).toBe('203.0.113.5')
  })
})

describe('main.ts wiring', () => {
  const main = readFileSync(fileURLToPath(new URL('../../main.ts', import.meta.url)), 'utf8')

  it('builds ONE policy, from the settings and with the notice, and binds it before it listens', () => {
    expect(main.match(/createAuthNetworkPolicy\(/g)).toHaveLength(1)
    const built = main.indexOf('const authNetwork = createAuthNetworkPolicy((key) => config.get')
    const bound = main.indexOf('\n  bindHubNetworkPolicy(authNetwork)')
    expect(built).toBeGreaterThan(-1)
    expect(main.slice(built, bound)).toContain('onUnknownProxy: createUnknownProxyNotice(')
    expect(bound).toBeGreaterThan(built)
    expect(main.indexOf('await app.listen(')).toBeGreaterThan(bound)
  })

  it('hands every addon route the client key of the hub', () => {
    const calls = main.split('buildAddonRouteRequest({').slice(1)
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.slice(0, call.indexOf('})'))).toContain(
        'clientKey: clientKeyFromRequest(request, authNetwork),',
      )
    }
  })
})
