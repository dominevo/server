/**
 * Hub mDNS advertisement (D838) — how `dominevo login` / `dominevo discover`
 * find a hub on the LAN.
 *
 * The hub publishes ONE `_dominevo._tcp` service for its HTTPS endpoint. There
 * is no mesh channel in it (D826 retired mesh UDP discovery on purpose) and
 * nothing secret: the TXT record carries the node id, the hub id (#494), the
 * version, the role and the address URL — finding a hub grants nothing, every client still signs
 * in.
 *
 * The advertised addresses are NOT ranked here. `url` is the `internal` role of the
 * address book; `httpUrl`, `publicUrl` and `publicUrls` are the `appConnections` and
 * `publicEndpoint` roles' answers, only sorted into kinds — an app tries local https,
 * local http, then public.
 *
 * The responder is injected so the logic is tested with a fake; the real one
 * wraps `@homebridge/ciao`.
 */
import { isIP } from 'node:net'

import type { HubAddressBook, IScopedLogger } from '@dominevo/types'
import {
  HUB_MDNS_ROLE,
  HUB_MDNS_SERVICE_TYPE,
  HUB_MDNS_TXT_KEYS,
  HUB_MDNS_TXT_STRING_MAX,
} from '@dominevo/types'
import { isAnnouncedHubId } from '../../kernel/hub-identity.js'

/** What one published service says. Every value is public. */
export interface HubMdnsAnnouncement {
  /** Instance name (`dominevo-<hubId>`, else `dominevo-<nodeId>`). */
  readonly name: string
  readonly type: string
  readonly port: number
  /** The IP literal the A/AAAA record is restricted to; null for a DNS name. */
  readonly address: string | null
  readonly txt: Readonly<Record<string, string>>
}

/** A published service the advertiser can withdraw. */
export interface HubMdnsHandle {
  stop(): Promise<void>
}

/** The responder seam: publish one announcement. */
export interface HubMdnsPublisher {
  publish(announcement: HubMdnsAnnouncement): Promise<HubMdnsHandle>
}

export interface HubMdnsInputs {
  readonly nodeId: string
  /** The hub's announced identity (`hub-<16 hex>`, hub-identity.ts); omitted unless valid. */
  readonly hubId?: string | null
  readonly version: string | null
  /** `getAddresses().roles.internal.resolved` — an https base URL or null. */
  readonly internalUrl: string | null
  /** The https twin of an http `internalUrl`, from the address book rows; null when none. */
  readonly internalHttpsTwin?: string | null
  /** `getAddresses().roles.appConnections.resolved`. */
  readonly appConnections?: readonly string[]
  /** `getAddresses().roles.publicEndpoint.resolved`. */
  readonly publicEndpoint?: string | null
}

/** What `readRoles` hands the advertiser: the roles' answers, unranked. */
export interface HubMdnsRoles {
  readonly internalUrl: string | null
  /** The https row of the same host as an http `internalUrl` (the book's twin), or null. */
  readonly internalHttpsTwin?: string | null
  readonly appConnections: readonly string[]
  readonly publicEndpoint: string | null
}

function originOfUrl(value: string): URL | null {
  try {
    const u = new URL(value)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null
  } catch {
    return null
  }
}

/** A name that only resolves on the LAN: an IP literal, `.local`, or a single label. */
function isLanHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '')
  return isIP(host) !== 0 || host.endsWith('.local') || !host.includes('.')
}

function fits(key: string, value: string): boolean {
  return Buffer.byteLength(`${key}=${value}`, 'utf8') <= HUB_MDNS_TXT_STRING_MAX
}

/**
 * The hub's origins by kind, sorted from the roles' answers, never ranked
 * (the mDNS TXT and `auth.getHubAddresses` both read this one derivation).
 * `lanHttps` is `internalOrigin`; the rest are the LAN http twin, the public
 * endpoint and every OTHER public app connection. Absent kinds are null / empty.
 */
export interface HubAddressOrigins {
  readonly lanHttps: string | null
  readonly lanHttp: string | null
  readonly public: string | null
  readonly publicOthers: readonly string[]
}

/** `internalOrigin` is the https origin the hub advertises on the LAN, or null when none. */
export function hubAddressOrigins(
  inputs: HubMdnsInputs,
  internalOrigin: string | null,
  fitsEntry: (key: string, value: string) => boolean = () => true,
): HubAddressOrigins {
  const urls = (inputs.appConnections ?? []).map(originOfUrl).filter((u): u is URL => u !== null)
  const internalHost = internalOrigin !== null ? new URL(internalOrigin).hostname : null
  const http =
    urls.find(
      (u) => u.protocol === 'http:' && internalHost !== null && u.hostname === internalHost,
    ) ?? urls.find((u) => u.protocol === 'http:' && isLanHost(u.hostname))
  const lanHttp =
    http !== undefined && fitsEntry(HUB_MDNS_TXT_KEYS.httpUrl, http.origin) ? http.origin : null
  const pub = inputs.publicEndpoint != null ? originOfUrl(inputs.publicEndpoint) : null
  const publicOrigin =
    pub !== null && pub.origin !== internalOrigin && !isLanHost(pub.hostname) ? pub.origin : null
  const publicFits =
    publicOrigin !== null && fitsEntry(HUB_MDNS_TXT_KEYS.publicUrl, publicOrigin)
      ? publicOrigin
      : null
  const others: string[] = []
  for (const u of urls) {
    if (isLanHost(u.hostname) || u.origin === internalOrigin || u.origin === publicOrigin) continue
    if (others.includes(u.origin)) continue
    if (!fitsEntry(HUB_MDNS_TXT_KEYS.publicUrls, [...others, u.origin].join(','))) continue
    others.push(u.origin)
  }
  return { lanHttps: internalOrigin, lanHttp, public: publicFits, publicOthers: others }
}

/** The extra TXT keys: LAN http twin and the public endpoint(s). Absent kinds are omitted. */
export function connectionTxt(
  inputs: HubMdnsInputs,
  internalOrigin: string,
): Record<string, string> {
  const origins = hubAddressOrigins(inputs, internalOrigin, fits)
  const out: Record<string, string> = {}
  if (origins.lanHttp !== null) out[HUB_MDNS_TXT_KEYS.httpUrl] = origins.lanHttp
  if (origins.public !== null) out[HUB_MDNS_TXT_KEYS.publicUrl] = origins.public
  if (origins.publicOthers.length > 0) {
    out[HUB_MDNS_TXT_KEYS.publicUrls] = origins.publicOthers.join(',')
  }
  return out
}

/** Why nothing is advertised, or the https origin that is. */
export type HubMdnsAdvertisedUrl =
  | { readonly kind: 'url'; readonly url: URL }
  | {
      readonly kind: 'none'
      readonly reason: 'no-internal-address' | 'no-https-twin' | 'invalid-internal-url'
    }

function parseUrl(value: string | null | undefined): URL | null {
  if (value === null || value === undefined) return null
  try {
    return new URL(value)
  } catch {
    return null
  }
}

/**
 * The https origin to advertise: the `internal` role's own answer when it is
 * https, else the https twin of the same host. The role itself is never changed
 * (cameras use it over http).
 */
export function advertisedUrlOf(inputs: HubMdnsInputs): HubMdnsAdvertisedUrl {
  if (inputs.internalUrl === null) return { kind: 'none', reason: 'no-internal-address' }
  const internal = parseUrl(inputs.internalUrl)
  if (internal === null) return { kind: 'none', reason: 'invalid-internal-url' }
  if (internal.protocol === 'https:') return checkedPort(internal)
  const twin = parseUrl(inputs.internalHttpsTwin)
  if (twin !== null && twin.protocol === 'https:' && twin.hostname === internal.hostname) {
    return checkedPort(twin)
  }
  return { kind: 'none', reason: 'no-https-twin' }
}

function checkedPort(url: URL): HubMdnsAdvertisedUrl {
  const port = url.port === '' ? 443 : Number.parseInt(url.port, 10)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { kind: 'none', reason: 'invalid-internal-url' }
  }
  return { kind: 'url', url }
}

function withdrawReason(advertised: HubMdnsAdvertisedUrl): string {
  if (advertised.kind === 'url') return 'no announcement could be built'
  switch (advertised.reason) {
    case 'no-https-twin':
      return 'internal address is not https and has no https twin'
    case 'invalid-internal-url':
      return 'internal address is not a usable https url'
    case 'no-internal-address':
      return 'no internal address'
  }
}

/** The announcement for the current address, or null when nothing qualifies. */
export function buildHubAnnouncement(inputs: HubMdnsInputs): HubMdnsAnnouncement | null {
  const advertised = advertisedUrlOf(inputs)
  if (advertised.kind === 'none') return null
  const url = advertised.url
  const port = url.port === '' ? 443 : Number.parseInt(url.port, 10)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const txt: Record<string, string> = {
    [HUB_MDNS_TXT_KEYS.nodeId]: inputs.nodeId,
    [HUB_MDNS_TXT_KEYS.role]: HUB_MDNS_ROLE,
    [HUB_MDNS_TXT_KEYS.url]: url.origin,
    ...connectionTxt(inputs, url.origin),
  }
  if (inputs.version !== null) txt[HUB_MDNS_TXT_KEYS.version] = inputs.version
  const hubId = isAnnouncedHubId(inputs.hubId) ? inputs.hubId : null
  if (hubId !== null) txt[HUB_MDNS_TXT_KEYS.hubId] = hubId
  return {
    // Two hubs on one LAN are two instance names, not `dominevo-hub (2)`.
    name: `dominevo-${hubId ?? inputs.nodeId}`,
    type: HUB_MDNS_SERVICE_TYPE,
    port,
    address: isIP(host) !== 0 ? host : null,
    txt,
  }
}

function announcementKey(a: HubMdnsAnnouncement): string {
  return JSON.stringify([a.name, a.type, a.port, a.address, a.txt])
}

export interface HubMdnsAdvertiserOptions {
  readonly publisher: HubMdnsPublisher
  readonly logger: IScopedLogger
  readonly nodeId: string
  /** The hub's announced identity; `null` when it could not be read. */
  readonly hubId?: string | null
  readonly version: string | null
  /** Reads the roles from the address book; may throw. */
  readonly readRoles: () => Promise<HubMdnsRoles>
}

/**
 * Keeps one mDNS service in step with the hub's `internal` address. `sync()`
 * is safe to call on any change; it never throws — a failure to advertise is
 * logged and the boot goes on.
 */
export class HubMdnsAdvertiser {
  private current: {
    readonly key: string
    readonly handle: HubMdnsHandle
  } | null = null
  private running = false
  private chain: Promise<void> = Promise.resolve()

  constructor(private readonly options: HubMdnsAdvertiserOptions) {}

  async start(): Promise<void> {
    this.running = true
    await this.sync()
  }

  /** Re-read the address and re-announce when it changed. Serialised. */
  sync(): Promise<void> {
    this.chain = this.chain.then(() => this.syncOnce())
    return this.chain
  }

  async stop(): Promise<void> {
    this.running = false
    await (this.chain = this.chain.then(() => this.withdraw()))
  }

  private async syncOnce(): Promise<void> {
    if (!this.running) return
    const { logger } = this.options
    try {
      const roles = await this.options.readRoles()
      const inputs: HubMdnsInputs = {
        nodeId: this.options.nodeId,
        hubId: this.options.hubId ?? null,
        version: this.options.version,
        ...roles,
      }
      const next = buildHubAnnouncement(inputs)
      if (next === null) {
        if (this.current !== null) {
          await this.withdraw()
          const advertised = advertisedUrlOf(inputs)
          const reason = withdrawReason(advertised)
          logger.info(`hub mDNS: ${reason}, advertisement withdrawn`, {
            meta: { url: inputs.internalUrl },
          })
        }
        return
      }
      const key = announcementKey(next)
      if (this.current?.key === key) return
      await this.withdraw()
      const handle = await this.options.publisher.publish(next)
      this.current = { key, handle }
      logger.info('hub mDNS: advertising _dominevo._tcp', {
        meta: {
          url: next.txt[HUB_MDNS_TXT_KEYS.url],
          port: next.port,
          httpUrl: next.txt[HUB_MDNS_TXT_KEYS.httpUrl] ?? null,
          publicUrl: next.txt[HUB_MDNS_TXT_KEYS.publicUrl] ?? null,
          publicUrls: next.txt[HUB_MDNS_TXT_KEYS.publicUrls] ?? null,
          hubId: next.txt[HUB_MDNS_TXT_KEYS.hubId] ?? null,
        },
      })
    } catch (err: unknown) {
      logger.warn('hub mDNS: could not advertise the hub (logins still work with --server)', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  private async withdraw(): Promise<void> {
    const held = this.current
    this.current = null
    if (held === null) return
    try {
      await held.handle.stop()
    } catch (err: unknown) {
      this.options.logger.warn('hub mDNS: withdraw failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
    }
  }
}

/**
 * The address a hub advertises: the `internal` role's answer, exactly as the
 * address book resolved it. Never re-ranked here (D729, D732).
 */
export function internalUrlOf(book: Pick<HubAddressBook, 'roles'>): string | null {
  return book.roles.internal.resolved
}

/** The roles the advertisement is built from, read straight from the address book (D729). */
export function mdnsRolesOf(
  book: Pick<HubAddressBook, 'roles'> & Partial<Pick<HubAddressBook, 'rows'>>,
): HubMdnsRoles {
  const internalUrl = book.roles.internal.resolved
  return {
    internalUrl,
    internalHttpsTwin: httpsTwinOfInternal(book.rows ?? [], internalUrl),
    appConnections: book.roles.appConnections.resolved,
    publicEndpoint: book.roles.publicEndpoint.resolved,
  }
}

/**
 * The origins a client may try, by kind, from the address book's roles: the same
 * derivation the mDNS TXT publishes (`connectionTxt`), so a client that asks the
 * hub and one that browses the LAN are told the same addresses (D729).
 */
export function hubOriginsOfBook(
  book: Pick<HubAddressBook, 'roles'> & Partial<Pick<HubAddressBook, 'rows'>>,
): HubAddressOrigins {
  const inputs: HubMdnsInputs = { nodeId: '', version: null, ...mdnsRolesOf(book) }
  const advertised = advertisedUrlOf(inputs)
  return hubAddressOrigins(inputs, advertised.kind === 'url' ? advertised.url.origin : null)
}

/** The address book's https row for the host of an http `internal` answer, if any. */
function httpsTwinOfInternal(
  rows: NonNullable<HubAddressBook['rows']>,
  internalUrl: string | null,
): string | null {
  const internal = parseUrl(internalUrl)
  if (internal === null || internal.protocol !== 'http:') return null
  const twins = rows
    .filter((row) => {
      const u = parseUrl(row.baseUrl)
      return (
        u !== null &&
        u.protocol === 'https:' &&
        u.hostname === internal.hostname &&
        row.eligible.includes('internal')
      )
    })
    .sort((a, b) => a.priority - b.priority)
  return twins[0]?.baseUrl ?? null
}
