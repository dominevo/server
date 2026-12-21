/**
 * link-endpoints — which hub address every link a notification carries is
 * built on, EXCEPT the tap: action buttons, attachment / media links, and the
 * admin page a system event taps into.
 *
 * D734: those links must work from outside the home network, so they follow
 * the hub's **Public endpoint** role (`local-network.getAddresses().roles
 * .publicEndpoint`). The **Notification taps** role
 * (`getNotificationEndpoint`) is deliberately not read here: it decides only
 * where a tap opens, and its default — the Dominevo app link — is no hub
 * address a signed link could resolve on. Before D734 these links followed the
 * notifications address first, so flagging a LAN address for taps quietly
 * moved every button and attachment onto the LAN.
 *
 * When `local-network` cannot answer, the ladder falls back to the connected
 * ingress and the LAN (`collectArtifactEndpoints`), and says so.
 */
import { type ConnectionEndpoint, type IScopedLogger, isAppLinkBase } from '@dominevo/types'

/** One candidate base URL, as `local-network.getConnectionEndpoints` returns it. */
export interface ArtifactEndpoint {
  readonly baseUrl: string
  readonly kind: 'lan-ipv4' | 'lan-ipv6' | 'public' | 'loopback'
  readonly priority: number
}

/**
 * Pick the base URL an artifact link should use: the LOWEST-priority-number
 * endpoint that is not loopback (the list is already ranked public > mesh >
 * LAN > loopback). `null` when only loopback is available — a link nobody
 * outside the host could open is worse than no link, because the notification
 * would arrive advertising media that 404s.
 */
export function pickArtifactBaseUrl(endpoints: readonly ArtifactEndpoint[]): string | null {
  const usable = endpoints
    .filter((e) => e.kind !== 'loopback')
    .toSorted((a, b) => a.priority - b.priority)
  return usable[0]?.baseUrl ?? null
}

/** The query params a signed artifact URL carries. */

/**
 * The hub's default HTTPS API port — the same constant `derive-hub-url.ts`
 * documents. Only a legacy hint for the LAN candidates: `local-network`
 * builds them with the port the hub really listens on.
 */
export const HUB_API_PORT = 4443

/**
 * Ranking of the public sources. All NEGATIVE: `local-network` gives its
 * preferred LAN interface priority `0`, so a public candidate has to sit below
 * zero to outrank it.
 */
const PRIORITY_PUBLIC_ENDPOINT = -400
const PRIORITY_CONNECTED = -200
const PRIORITY_EXTERNAL_LIST = -100

/**
 * Build the ranked candidate list for every link a notification carries
 * (buttons, attachments / media, admin links): the hub's PUBLIC ENDPOINT
 * (D734), then — only reached when that is unknown — the connected external
 * ingress (tunnels), then the LAN addresses. Every source is best-effort — one
 * that throws contributes nothing rather than costing the whole list.
 *
 * The notification-taps address is deliberately NOT an input: it decides only
 * where a tap opens, and its default (the app link) is no hub address.
 */
export async function collectArtifactEndpoints(sources: {
  /**
   * The hub's `publicEndpoint` role (`local-network.getAddresses().roles
   * .publicEndpoint.resolved`): the address flagged on the Network page, else
   * the automatic tunnel → mesh → LAN pick. Outranks every other source.
   */
  readonly publicEndpoint?: string | undefined
  /**
   * The CONNECTED single ingress (`network-access.getStatus().endpoint`).
   * This is the primary public source, not `listEndpoints`: the cap documents
   * that "providers that expose only ONE endpoint just omit `listEndpoints`",
   * and the common case (one tunnel) is exactly that — the live hub had a
   * connected `https://…` tunnel while `listEndpoints` answered `[]`, so the
   * first artifact link went out on the LAN address (2026-07-30).
   */
  readonly getConnected: () => Promise<{ url: string; protocol: string } | null>
  readonly listExternal: () => Promise<readonly { url: string; protocol: string }[]>
  readonly listLan: (port: number) => Promise<readonly ArtifactEndpoint[]>
  readonly logger: IScopedLogger
}): Promise<readonly ArtifactEndpoint[]> {
  const out: ArtifactEndpoint[] = []
  const publicEndpoint = sources.publicEndpoint
  // The hub refuses the app link for this role; refused here too, because a
  // signed media link or an action button minted on it would 404 at the
  // central domain. Only taps take the app form (`default-tap-url.ts`).
  if (publicEndpoint !== undefined && publicEndpoint !== '' && !isAppLinkBase(publicEndpoint)) {
    out.push({ baseUrl: publicEndpoint, kind: 'public', priority: PRIORITY_PUBLIC_ENDPOINT })
  }
  try {
    const connected = await sources.getConnected()
    if (connected !== null && connected.protocol === 'https') {
      out.push({ baseUrl: connected.url, kind: 'public', priority: PRIORITY_CONNECTED })
    }
  } catch (err) {
    sources.logger.debug('connected endpoint lookup failed', { meta: { error: String(err) } })
  }
  try {
    const external = await sources.listExternal()
    for (const [i, e] of external.entries()) {
      if (e.protocol !== 'https') continue
      out.push({ baseUrl: e.url, kind: 'public', priority: PRIORITY_EXTERNAL_LIST + i })
    }
  } catch (err) {
    sources.logger.debug('external endpoint lookup failed', { meta: { error: String(err) } })
  }
  try {
    out.push(...(await sources.listLan(HUB_API_PORT)))
  } catch (err) {
    sources.logger.debug('LAN endpoint lookup failed', { meta: { error: String(err) } })
  }
  return out
}

/** The `publicEndpoint` slice of `getAddresses()` this reads. */
export interface NcPublicEndpointAnswer {
  readonly roles: { readonly publicEndpoint: { readonly resolved: string | null } }
}

export interface NcIngressEndpoint {
  readonly url: string
  readonly protocol: string
}

export interface NcIngressStatus {
  readonly connected: boolean
  readonly endpoint: NcIngressEndpoint | null
}

// Type aliases, not interfaces: the generated tRPC inputs carry an index
// signature, which an object type alias satisfies and an interface does not.
export type NcPortInput = { readonly port: number }

export type NcAddressesInput = { readonly scheme?: 'http' | 'https' }

export interface NcConnectionEndpointsAnswer {
  readonly endpoints: readonly ConnectionEndpoint[]
}

/** The slices of `ctx.api` the link ladder reads. */
export interface NcLinkEndpointApi {
  readonly localNetwork: {
    readonly getAddresses: { query(input: NcAddressesInput): Promise<NcPublicEndpointAnswer> }
    readonly getConnectionEndpoints: {
      query(input: NcPortInput): Promise<NcConnectionEndpointsAnswer>
    }
  }
  readonly networkAccess: {
    readonly getStatus: { query(): Promise<NcIngressStatus> }
    readonly listEndpoints: { query(): Promise<readonly NcIngressEndpoint[]> }
  }
}

async function publicEndpointAddress(
  api: NcLinkEndpointApi,
  logger: IScopedLogger,
): Promise<string | undefined> {
  try {
    const { roles } = await api.localNetwork.getAddresses.query({})
    return roles.publicEndpoint.resolved ?? undefined
  } catch (err) {
    logger.warn('nc links: public endpoint unreadable — using the ingress ladder', {
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
    return undefined
  }
}

/** The ranked base-URL candidates for a notification's non-tap links. */
export async function notificationLinkEndpoints(
  api: NcLinkEndpointApi,
  logger: IScopedLogger,
): Promise<readonly ArtifactEndpoint[]> {
  return collectArtifactEndpoints({
    publicEndpoint: await publicEndpointAddress(api, logger),
    getConnected: async () => {
      const status = await api.networkAccess.getStatus.query()
      logger.debug('artifact base-url: connected ingress', {
        meta: {
          connected: status.connected,
          url: status.endpoint?.url ?? null,
          protocol: status.endpoint?.protocol ?? null,
        },
      })
      return status.connected && status.endpoint !== null
        ? { url: status.endpoint.url, protocol: status.endpoint.protocol }
        : null
    },
    listExternal: async () => {
      const entries = await api.networkAccess.listEndpoints.query()
      return entries.map((e) => ({ url: e.url, protocol: e.protocol }))
    },
    listLan: async (port) => {
      const res = await api.localNetwork.getConnectionEndpoints.query({ port })
      // The app link is no hub address a media link or a button can be
      // minted on, and a custom address (in the palette when flagged for app
      // connections) is not a LAN candidate: a custom public endpoint already
      // leads this ladder.
      return res.endpoints.flatMap((e) =>
        e.kind === 'app-link' || e.kind === 'custom'
          ? []
          : [{ baseUrl: e.baseUrl, kind: e.kind, priority: e.priority }],
      )
    },
    logger,
  })
}
