import { staticJwtSigningKey } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { AuthService } from '../../../core/auth/auth.service.js'
import { createAuthRouter } from '../auth.router.js'

/**
 * `auth.getHubAddresses`: the hub's origins by kind, from the `local-network`
 * roles. The LAN ones go only to a caller on a private address.
 */

function makeAuth(): AuthService {
  return new AuthService(
    { get: () => undefined, update(): void {} } as never,
    undefined,
    staticJwtSigningKey('hub-addresses-secret'),
  )
}

const LAN_HTTPS = 'https://192.0.2.10:4443'
const LAN_HTTP = 'http://192.0.2.10:4480'
const PUBLIC = 'https://cams.example.top'
const OTHER = 'https://alt.example.org'

function book(roles: {
  internal?: string | null
  appConnections?: string[]
  publicEndpoint?: string | null
}) {
  return {
    rows: [],
    roles: {
      internal: { resolved: roles.internal ?? null },
      appConnections: { resolved: roles.appConnections ?? [] },
      publicEndpoint: { resolved: roles.publicEndpoint ?? null },
      notificationTaps: { resolved: ['http://192.0.2.99:4480'] },
    },
  }
}

function caller(addressBook: unknown | null, peer: string) {
  const registry = {
    getSingleton: (name: string) =>
      name === 'local-network' && addressBook !== null
        ? { getAddresses: async () => addressBook }
        : null,
    getCollection: () => [],
    getCollectionEntries: () => [],
    isProviderDisabled: () => false,
  }
  const router = createAuthRouter(makeAuth(), registry as never, null, undefined, undefined, null, {
    hubIdentity: () => ({ hubId: 'hub-0123456789abcdef', version: '1.2.3' }),
  })
  return router.createCaller({
    user: null,
    req: { headers: {}, socket: { remoteAddress: peer } },
  } as never)
}

const FULL = book({
  internal: LAN_HTTPS,
  appConnections: [LAN_HTTP, PUBLIC, OTHER],
  publicEndpoint: PUBLIC,
})

describe('auth.getHubAddresses', () => {
  it('a LAN caller gets every origin, and nothing but origins', async () => {
    const out = await caller(FULL, '192.168.1.20').getHubAddresses()
    expect(out).toEqual({
      hubId: 'hub-0123456789abcdef',
      version: '1.2.3',
      lanHttps: LAN_HTTPS,
      lanHttp: LAN_HTTP,
      public: PUBLIC,
      publicOthers: [OTHER],
    })
    expect(JSON.stringify(out)).not.toContain('192.0.2.99')
  })

  it('a public caller gets the LAN fields null', async () => {
    const out = await caller(FULL, '203.0.113.7').getHubAddresses()
    expect(out.lanHttps).toBeNull()
    expect(out.lanHttp).toBeNull()
    expect(out.public).toBe(PUBLIC)
    expect(out.publicOthers).toEqual([OTHER])
    expect(out.hubId).toBe('hub-0123456789abcdef')
  })

  it('unknown roles answer nulls, never invented values', async () => {
    const out = await caller(book({}), '192.168.1.20').getHubAddresses()
    expect(out).toEqual({
      hubId: 'hub-0123456789abcdef',
      version: '1.2.3',
      lanHttps: null,
      lanHttp: null,
      public: null,
      publicOthers: [],
    })
  })

  it('local-network not up: nulls, identity still answered', async () => {
    const out = await caller(null, '192.168.1.20').getHubAddresses()
    expect(out.lanHttps).toBeNull()
    expect(out.public).toBeNull()
    expect(out.version).toBe('1.2.3')
  })

  it('a caller with no known address is not treated as LAN', async () => {
    const out = await caller(FULL, '').getHubAddresses()
    expect(out.lanHttps).toBeNull()
    expect(out.lanHttp).toBeNull()
  })
})
