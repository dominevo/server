/**
 * D734: every link a notification carries EXCEPT the tap — buttons,
 * attachments / media, admin links — is built on the hub's public endpoint,
 * whatever the notification-taps role says. The fake API answers the taps
 * role with something different on purpose: a resolver that read it would
 * mint on that address and fail here.
 */
import type { ConnectionEndpoint } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import {
  type ArtifactEndpoint,
  collectArtifactEndpoints,
  type NcLinkEndpointApi,
  notificationLinkEndpoints,
  pickArtifactBaseUrl,
} from '../link-endpoints.js'

const PUBLIC = 'https://cams.example.org'
const LAN: ConnectionEndpoint = {
  label: 'LAN — eth0',
  baseUrl: 'https://192.0.2.10:4443',
  kind: 'lan-ipv4',
  interfaceKind: 'lan',
  plausible: true,
  plausibleReason: '',
  priority: 0,
}

function api(publicEndpoint: string | null | Error): NcLinkEndpointApi & {
  readonly getNotificationEndpoint: ReturnType<typeof vi.fn>
} {
  const getNotificationEndpoint = vi.fn(async () => ({
    baseUrl: 'http://192.0.2.10:4480',
    resolved: 'http://192.0.2.10:4480',
  }))
  return {
    getNotificationEndpoint,
    localNetwork: {
      getAddresses: {
        query: async () => {
          if (publicEndpoint instanceof Error) throw publicEndpoint
          return { roles: { publicEndpoint: { resolved: publicEndpoint } } }
        },
      },
      getConnectionEndpoints: { query: async () => ({ endpoints: [LAN] }) },
    },
    networkAccess: {
      getStatus: {
        query: async () => ({
          connected: true,
          endpoint: { url: 'https://tunnel.example', protocol: 'https' },
        }),
      },
      listEndpoints: { query: async () => [] },
    },
  }
}

describe('notificationLinkEndpoints', () => {
  it('buttons, media and admin links resolve on the public endpoint', async () => {
    const fake = api(PUBLIC)
    const out = await notificationLinkEndpoints(fake, makeSilentLogger())
    expect(pickArtifactBaseUrl(out)).toBe(PUBLIC)
    expect(fake.getNotificationEndpoint).not.toHaveBeenCalled()
  })

  it('a public endpoint on the LAN wins over the connected tunnel — it is the operator answer', async () => {
    const out = await notificationLinkEndpoints(api('http://192.0.2.10:4480'), makeSilentLogger())
    expect(pickArtifactBaseUrl(out)).toBe('http://192.0.2.10:4480')
  })

  it('an unreadable public endpoint falls back to the ingress ladder', async () => {
    const out = await notificationLinkEndpoints(api(new Error('down')), makeSilentLogger())
    expect(pickArtifactBaseUrl(out)).toBe('https://tunnel.example')
  })
})

// Priority 0 — exactly what `local-network` gives its PREFERRED interface. A fixture that used 10
// let a tunnel tie and win by insertion order, so the LAN won in production and the test stayed
// green for the wrong reason.
const HUB_LAN: ArtifactEndpoint = {
  baseUrl: 'https://hub.lan:4443',
  kind: 'lan-ipv4',
  priority: 0,
}
const LOOPBACK: ArtifactEndpoint = {
  baseUrl: 'https://127.0.0.1:4443',
  kind: 'loopback',
  priority: 1000,
}

describe('collectArtifactEndpoints', () => {
  const logger = makeSilentLogger()

  it('falls back to the LAN address when nothing public is configured', async () => {
    const out = await collectArtifactEndpoints({
      getConnected: async () => null,
      listExternal: async () => [],
      listLan: async () => [HUB_LAN, LOOPBACK],
      logger,
    })
    expect(pickArtifactBaseUrl(out)).toBe(HUB_LAN.baseUrl)
  })

  it('a failing source contributes nothing instead of failing the list', async () => {
    const out = await collectArtifactEndpoints({
      getConnected: async () => null,
      listExternal: async () => {
        throw new Error('network-access down')
      },
      listLan: async () => [HUB_LAN],
      logger,
    })
    expect(pickArtifactBaseUrl(out)).toBe(HUB_LAN.baseUrl)
  })

  it('skips a non-https tunnel', async () => {
    const out = await collectArtifactEndpoints({
      getConnected: async () => null,
      listExternal: async () => [{ url: 'http://plain.example', protocol: 'http' }],
      listLan: async () => [HUB_LAN],
      logger,
    })
    expect(pickArtifactBaseUrl(out)).toBe(HUB_LAN.baseUrl)
  })
})

describe('collectArtifactEndpoints — the CONNECTED single ingress', () => {
  const logger = makeSilentLogger()

  // The live hub had a connected `https://dominevo…` tunnel while
  // `listEndpoints` answered `[]` (the cap lets a single-endpoint provider omit
  // that method entirely), so the first artifact link ever minted went out on
  // the LAN address.
  it('prefers the connected tunnel over the LAN even when listEndpoints is empty', async () => {
    const out = await collectArtifactEndpoints({
      getConnected: async () => ({ url: 'https://cams.example.top', protocol: 'https' }),
      listExternal: async () => [],
      listLan: async () => [HUB_LAN],
      logger,
    })
    expect(pickArtifactBaseUrl(out)).toBe('https://cams.example.top')
  })

  it('ignores a DISCONNECTED ingress', async () => {
    const out = await collectArtifactEndpoints({
      getConnected: async () => null,
      listExternal: async () => [],
      listLan: async () => [HUB_LAN],
      logger,
    })
    expect(pickArtifactBaseUrl(out)).toBe(HUB_LAN.baseUrl)
  })
})

describe('collectArtifactEndpoints — the hub PUBLIC ENDPOINT (D734)', () => {
  const logger = makeSilentLogger()

  it('outranks the connected tunnel and the LAN', async () => {
    const out = await collectArtifactEndpoints({
      publicEndpoint: 'https://public.example',
      getConnected: async () => ({ url: 'https://tunnel.example', protocol: 'https' }),
      listExternal: async () => [],
      listLan: async () => [HUB_LAN],
      logger,
    })
    expect(pickArtifactBaseUrl(out)).toBe('https://public.example')
  })

  it('the Dominevo app link is never a hub base — media keeps the hub ladder', async () => {
    const out = await collectArtifactEndpoints({
      publicEndpoint: 'https://viewer.dominevo.app',
      getConnected: async () => ({ url: 'https://tunnel.example', protocol: 'https' }),
      listExternal: async () => [],
      listLan: async () => [HUB_LAN],
      logger,
    })
    expect(pickArtifactBaseUrl(out)).toBe('https://tunnel.example')
    expect(out.some((e) => e.baseUrl.includes('zentik'))).toBe(false)
  })

  it('an unreadable public endpoint falls back to the ingress ladder', async () => {
    const out = await collectArtifactEndpoints({
      getConnected: async () => ({ url: 'https://tunnel.example', protocol: 'https' }),
      listExternal: async () => [],
      listLan: async () => [HUB_LAN],
      logger,
    })
    expect(pickArtifactBaseUrl(out)).toBe('https://tunnel.example')
  })
})
