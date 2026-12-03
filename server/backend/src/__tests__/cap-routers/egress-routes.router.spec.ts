/**
 * `egress-routes` (planning#858 P1) through the REAL router: every method is admin-only, hands its
 * whole input to the provider, and a malformed input is refused before the provider is reached.
 */
import { METHOD_ACCESS_MAP } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildCapRouterForTest, invokeProcedure, makeCtx } from './harness.js'

type Call = { readonly method: string; readonly input: unknown }

const KEY = `${'A'.repeat(43)}=`
const ROUTE = {
  name: 'vpn',
  nodeId: 'hub',
  kind: 'vpn-wireguard',
  config: {
    address: '10.5.0.2/32',
    publicKey: KEY,
    endpoint: '198.51.100.7:51820',
    dns: '1.1.1.1',
    mtu: 1280,
  },
  secrets: { privateKey: KEY },
}
const RUNTIME = {
  state: 'ready',
  verdict: 'ok',
  exitIp: null,
  directIp: null,
  reason: null,
  since: 1,
  lastCheckedAt: null,
  frontPort: 4000,
  epoch: 1,
}

function provider(seen: Call[]) {
  const record = (method: string, answer: unknown) => async (input: unknown) => {
    seen.push({ method, input })
    return answer
  }
  return {
    listRoutes: record('listRoutes', []),
    upsertRoute: record('upsertRoute', { id: 'r1' }),
    deleteRoute: record('deleteRoute', { ok: true }),
    resolveNordPreset: record('resolveNordPreset', {
      hostname: 'ch1.nordvpn.com',
      endpoint: '1.2.3.4:51820',
      publicKey: KEY,
    }),
    getRuntime: record('getRuntime', RUNTIME),
    listRuntimes: record('listRuntimes', { nodeId: 'hub', runtimes: [] }),
    refreshRoutes: record('refreshRoutes', { running: 0 }),
    testRoute: record('testRoute', RUNTIME),
    restartRoute: record('restartRoute', null),
    acquire: record('acquire', { ok: false, reason: 'wrong-node', detail: 'x' }),
    importRoute: record('importRoute', { id: 'r1', created: true }),
  }
}

const CASES = [
  ['listRoutes', {}],
  ['upsertRoute', ROUTE],
  ['deleteRoute', { id: 'r1' }],
  ['resolveNordPreset', { country: 'CH' }],
  ['getRuntime', { routeId: 'r1' }],
  ['listRuntimes', {}],
  ['refreshRoutes', {}],
  ['testRoute', { routeId: 'r1' }],
  ['restartRoute', { routeId: 'r1' }],
  ['acquire', { routeId: 'r1', purpose: 'scrape' }],
  ['importRoute', { externalKey: 'k', route: ROUTE }],
] as const

describe('egress-routes: live router', () => {
  it.each(CASES)('%s is an admin method of the egress-routes cap', (method) => {
    expect(METHOD_ACCESS_MAP[`egressRoutes.${method}`]).toMatchObject({ capName: 'egress-routes' })
  })

  it.each(CASES)('%s hands its input to the provider for an admin', async (method, input) => {
    const seen: Call[] = []
    const router = buildCapRouterForTest('egress-routes', () => provider(seen))
    const result = await invokeProcedure(router, method, makeCtx('admin'), input)
    expect(result).toMatchObject({ ok: true })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.method).toBe(method)
  })

  it.each(CASES)('%s refuses a non-admin user', async (method, input) => {
    const seen: Call[] = []
    const router = buildCapRouterForTest('egress-routes', () => provider(seen))
    const result = await invokeProcedure(router, method, makeCtx('user'), input)
    expect(result).toMatchObject({ ok: false })
    expect(seen).toEqual([])
  })

  it.each([
    ['upsertRoute', { name: 'x', nodeId: 'hub', kind: 'teleport', config: {} }],
    ['deleteRoute', {}],
    ['acquire', { routeId: 'r1' }],
    ['acquire', { routeId: '', purpose: 'p' }],
    ['importRoute', { route: ROUTE }],
  ] as const)('%s refuses a malformed input before the provider', async (method, input) => {
    const seen: Call[] = []
    const router = buildCapRouterForTest('egress-routes', () => provider(seen))
    const result = await invokeProcedure(router, method, makeCtx('admin'), input)
    expect(result).toMatchObject({ ok: false, code: 'BAD_REQUEST' })
    expect(seen).toEqual([])
  })
})
