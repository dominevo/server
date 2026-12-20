/**
 * The delivery index of the app push (planning#1285 S3): what a phone holding its device
 * credential may open of ONE delivery, by the delivery id the push names.
 *
 * It maps `deliveryId` to the person the delivery was addressed to, the camera it is about and
 * its media (`<kind>` or `<kind>/<n>` to an artifact id on the shelf). The bytes stay on the
 * artifact shelf; this only says whose they are.
 *
 * It reads from memory and is persisted behind each registration (`DeliveryIndexStore`, a records
 * kind): a restart re-reads it with {@link NcDeliveryIndex.hydrate}, so a push opened hours later
 * still finds its media and its live view (planning#1384). Before hydrate has answered, or with no
 * store, a lookup answers `unknown`. Entries live 24 h, because a notification is re-opened from
 * the Notification Center hours later, and the oldest goes first past {@link DELIVERY_INDEX_MAX}.
 */
import { createHash } from 'node:crypto'
import type { CamProfile, IScopedLogger, NcLiveTransport } from '@dominevo/types'
import type { DeliveryIndexStore, PersistedDelivery } from './delivery-index-store.js'

/**
 * How long a delivery stays openable: its attachments AND its live view (one window, so the two
 * can never disagree about how old a notification may be).
 */
export const DELIVERY_INDEX_TTL_MS = 24 * 3600_000
export const DELIVERY_INDEX_MAX = 2000

/** The media kinds a delivery names, as they travel in the route. */
export const DELIVERY_MEDIA_KINDS = ['still', 'gif', 'clip', 'audio'] as const
export type DeliveryMediaKind = (typeof DELIVERY_MEDIA_KINDS)[number]

/** The canonical attachment media type of a kind (`live-grant` has no bytes and no kind). */
export function deliveryKindOf(
  mediaType: 'image' | 'gif' | 'video' | 'audio' | 'live-grant' | 'controls-grant',
): DeliveryMediaKind | null {
  switch (mediaType) {
    case 'image':
      return 'still'
    case 'gif':
      return 'gif'
    case 'video':
      return 'clip'
    case 'audio':
      return 'audio'
    case 'live-grant':
    case 'controls-grant':
      return null
  }
}

export interface DeliveryMediaItem {
  readonly kind: DeliveryMediaKind
  readonly artifactId: string
}

export interface DeliveryRecord {
  readonly deliveryId: string
  /** The person the delivery was addressed to: the only one its media opens for. */
  readonly ownerUserId: string
  /** The camera the delivery is about; absent for a system notification. */
  readonly cameraDeviceId?: number
  readonly media: readonly DeliveryMediaItem[]
  /**
   * The codes of the rule buttons the push carries (the grant ids the hub minted for them): a
   * phone runs one only through this delivery, so a code opens nothing for anyone it was not
   * sent to. Absent = none.
   */
  readonly actionCodes?: readonly string[]
  /** The rule's live transport (planning#1359). Absent = webrtc. */
  readonly liveTransport?: NcLiveTransport
  /** The stream an `hls` live view is cut from. Absent = the default live profile. */
  readonly liveProfile?: CamProfile
}

/** Why a lookup refused; each is typed on the wire and in the log. */
export type DeliveryRefusal = 'unknown' | 'expired' | 'not-owner' | 'no-such-media'

export type DeliveryLookup =
  | {
      readonly ok: true
      readonly record: DeliveryRecord
      /** How long ago the delivery was first registered. */
      readonly ageMs: number
    }
  | { readonly ok: false; readonly reason: DeliveryRefusal; readonly cameraDeviceId?: number }

/** What a hydrate read and kept; the caller logs it (a restart that loaded 0 is worth a line). */
export interface DeliveryHydration {
  readonly loaded: number
  readonly expired: number
  readonly evicted: number
}

interface Held {
  readonly record: DeliveryRecord
  /** Everyone the delivery was addressed to: a group's members each own it for their own view. */
  readonly owners: ReadonlySet<string>
  readonly registeredAt: number
  readonly expiresAt: number
}

const PATH_SAFE = /^[A-Za-z0-9\-_.:@]$/

/**
 * A delivery id as ONE path segment of the phone's notification extension, which accepts only
 * `A-Za-z0-9-_.~:@` and refuses a `+`, a `/`, a space or a `%` (planning#1401). A character
 * outside that set (and `~` itself) is written `~` + the hex of each UTF-8 byte; a plain id is
 * unchanged. {@link deliveryIdOfSegment} reads it back.
 */
export function deliveryPathSegment(deliveryId: string): string {
  const spelled = spellSegment(deliveryId)
  return spelled.length <= PATH_SEGMENT_MAX ? spelled : deliveryAlias(deliveryId)
}

/**
 * The extension refuses a whole path over 256 characters (counted on the path it was handed, not
 * on the percent-encoded request). `controls/<camera>/<segment>` is the longest, so a segment
 * past this bound is replaced by {@link deliveryAlias}.
 */
export const PATH_SEGMENT_MAX = 200

/** `~h` + 32 hex of the id's SHA-256: stable, 34 characters, and no escape spells it (`h` is not hex). */
export function deliveryAlias(deliveryId: string): string {
  return `~h${createHash('sha256').update(deliveryId).digest('hex').slice(0, 32)}`
}

function spellSegment(deliveryId: string): string {
  let out = ''
  for (const ch of deliveryId) {
    if (PATH_SAFE.test(ch)) {
      out += ch
      continue
    }
    for (const byte of Buffer.from(ch, 'utf8')) {
      out += `~${byte.toString(16).toUpperCase().padStart(2, '0')}`
    }
  }
  return out
}

/** The delivery id a {@link deliveryPathSegment} spells; a segment with no `~` escape is the id. */
export function deliveryIdOfSegment(segment: string): string {
  if (segment.startsWith('~h')) return segment
  if (!segment.includes('~')) return segment
  const bytes: number[] = []
  for (let i = 0; i < segment.length; i += 1) {
    const hex = segment[i] === '~' ? segment.slice(i + 1, i + 3) : ''
    if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(Number.parseInt(hex, 16))
      i += 2
    } else {
      bytes.push(...Buffer.from(segment[i] ?? '', 'utf8'))
    }
  }
  return Buffer.from(bytes).toString('utf8')
}

/** The path a delivery's media travels under: `media/<deliveryId>/<kind>` or `.../<kind>/<n>`. */
export function deliveryMediaPaths(
  deliveryId: string,
  kinds: readonly DeliveryMediaKind[],
): readonly string[] {
  const totals = new Map<DeliveryMediaKind, number>()
  for (const kind of kinds) totals.set(kind, (totals.get(kind) ?? 0) + 1)
  const seen = new Map<DeliveryMediaKind, number>()
  const segment = deliveryPathSegment(deliveryId)
  return kinds.map((kind) => {
    const n = seen.get(kind) ?? 0
    seen.set(kind, n + 1)
    return (totals.get(kind) ?? 0) > 1
      ? `media/${segment}/${kind}/${n}`
      : `media/${segment}/${kind}`
  })
}

function liveFieldsOf(
  record: DeliveryRecord,
): Pick<DeliveryRecord, 'liveTransport' | 'liveProfile'> {
  return {
    ...(record.liveTransport !== undefined ? { liveTransport: record.liveTransport } : {}),
    ...(record.liveProfile !== undefined ? { liveProfile: record.liveProfile } : {}),
  }
}

export class NcDeliveryIndex {
  private readonly entries = new Map<string, Held>()
  /**
   * Ids that were held and are gone (with the camera they were about, when it had one), so a
   * late lookup says `expired` and not `unknown`, and its log line can name the camera.
   */
  private readonly gone = new Map<string, number | undefined>()

  constructor(
    private readonly now: () => number = Date.now,
    private store?: DeliveryIndexStore,
    private logger?: IScopedLogger,
  ) {}

  /**
   * Give an index built before the addon had its records a durable half. The addon builds the
   * index with its fields, and `ctx.records` exists only once it boots.
   */
  attach(store: DeliveryIndexStore, logger: IScopedLogger): void {
    this.store = store
    this.logger = logger
    // Whatever was registered before the store existed is stored now, not lost to a restart.
    for (const held of this.entries.values()) this.persist(held)
  }

  private persist(held: Held): void {
    this.store?.save({
      record: held.record,
      owners: [...held.owners],
      registeredAt: held.registeredAt,
      expiresAt: held.expiresAt,
    })
  }

  /**
   * Re-read the stored deliveries after a restart. Expired rows are dropped (and remembered as
   * `expired`), the newest {@link DELIVERY_INDEX_MAX} are kept, and anything registered while the
   * read was in flight wins over the stored copy.
   */
  async hydrate(): Promise<DeliveryHydration> {
    if (this.store === undefined) return { loaded: 0, expired: 0, evicted: 0 }
    const rows = await this.store.load()
    const at = this.now()
    const live: PersistedDelivery[] = []
    let expired = 0
    for (const row of rows) {
      if (row.expiresAt <= at) {
        expired += 1
        this.forget(row.record.deliveryId, row.record.cameraDeviceId)
        this.store.remove(row.record.deliveryId)
        continue
      }
      live.push(row)
    }
    live.sort((a, b) => a.registeredAt - b.registeredAt)
    let evicted = 0
    for (const row of live.slice(0, Math.max(0, live.length - DELIVERY_INDEX_MAX))) {
      evicted += 1
      this.forget(row.record.deliveryId, row.record.cameraDeviceId)
      this.store.remove(row.record.deliveryId)
    }
    const kept = live.slice(Math.max(0, live.length - DELIVERY_INDEX_MAX))
    const fresh = new Map(this.entries)
    this.entries.clear()
    for (const row of kept) {
      this.entries.set(row.record.deliveryId, {
        record: row.record,
        owners: new Set(row.owners),
        registeredAt: row.registeredAt,
        expiresAt: row.expiresAt,
      })
    }
    for (const [id, held] of fresh) {
      this.entries.delete(id)
      this.entries.set(id, held)
    }
    this.trim()
    this.logger?.info('delivery index loaded', {
      meta: { loaded: this.entries.size, expired, evicted },
    })
    return { loaded: this.entries.size, expired, evicted }
  }

  register(record: DeliveryRecord): void {
    const at = this.now()
    this.purge(at)
    // A second registration of one delivery (a group's next member, a retry, the media after
    // the live view) adds its owner and keeps the media already named.
    const earlier = this.entries.get(record.deliveryId)
    this.entries.delete(record.deliveryId)
    const held: Held = {
      record:
        earlier === undefined
          ? record
          : {
              ...record,
              media: record.media.length === 0 ? earlier.record.media : record.media,
              actionCodes: [
                ...new Set([...(earlier.record.actionCodes ?? []), ...(record.actionCodes ?? [])]),
              ],
              // The controls reference registers the same delivery with no live fields: it must
              // not erase the transport the live reference froze.
              ...liveFieldsOf(record.liveTransport === undefined ? earlier.record : record),
            },
      owners: new Set([...(earlier?.owners ?? []), record.ownerUserId]),
      registeredAt: earlier?.registeredAt ?? at,
      expiresAt: at + DELIVERY_INDEX_TTL_MS,
    }
    this.entries.set(record.deliveryId, held)
    this.persist(held)
    this.trim()
  }

  /** The delivery id a path segment names: a spelled id, or an alias resolved against the held ids. */
  idOfSegment(segment: string): string {
    if (!segment.startsWith('~h')) return deliveryIdOfSegment(segment)
    for (const id of this.entries.keys()) if (deliveryAlias(id) === segment) return id
    for (const id of this.gone.keys()) if (deliveryAlias(id) === segment) return id
    return segment
  }

  /** The record when `userId` is who it was addressed to; a typed refusal otherwise. */
  lookup(deliveryId: string, userId: string): DeliveryLookup {
    const held = this.entries.get(deliveryId)
    if (held === undefined) {
      if (!this.gone.has(deliveryId)) return { ok: false, reason: 'unknown' }
      const goneCamera = this.gone.get(deliveryId)
      return {
        ok: false,
        reason: 'expired',
        ...(goneCamera === undefined ? {} : { cameraDeviceId: goneCamera }),
      }
    }
    if (held.expiresAt <= this.now()) {
      this.drop(deliveryId, held)
      const expiredCamera = held.record.cameraDeviceId
      return {
        ok: false,
        reason: 'expired',
        ...(expiredCamera === undefined ? {} : { cameraDeviceId: expiredCamera }),
      }
    }
    const cameraDeviceId = held.record.cameraDeviceId
    if (!held.owners.has(userId)) {
      return {
        ok: false,
        reason: 'not-owner',
        ...(cameraDeviceId === undefined ? {} : { cameraDeviceId }),
      }
    }
    return { ok: true, record: held.record, ageMs: this.now() - held.registeredAt }
  }

  /** The artifact behind `<kind>` or `<kind>/<n>` of a record, or null. */
  static mediaOf(
    record: DeliveryRecord,
    kind: string,
    n: string | undefined,
  ): DeliveryMediaItem | null {
    const ofKind = record.media.filter((item) => item.kind === kind)
    if (n === undefined) return ofKind.length === 1 ? (ofKind[0] ?? null) : null
    const index = Number(n)
    return Number.isInteger(index) && ofKind.length > 1 ? (ofKind[index] ?? null) : null
  }

  size(): number {
    return this.entries.size
  }

  private purge(at: number): void {
    for (const [id, held] of this.entries) {
      if (held.expiresAt > at) continue
      this.drop(id, held)
    }
  }

  /** The oldest goes first past {@link DELIVERY_INDEX_MAX}. */
  private trim(): void {
    while (this.entries.size > DELIVERY_INDEX_MAX) {
      const oldest = this.entries.entries().next().value
      if (oldest === undefined) break
      this.drop(oldest[0], oldest[1])
    }
  }

  private drop(id: string, held: Held): void {
    this.entries.delete(id)
    this.forget(id, held.record.cameraDeviceId)
    this.store?.remove(id)
  }

  private forget(id: string, cameraDeviceId: number | undefined): void {
    this.gone.set(id, cameraDeviceId)
    if (this.gone.size > DELIVERY_INDEX_MAX) {
      const oldest = this.gone.keys().next().value
      if (oldest !== undefined) this.gone.delete(oldest)
    }
  }
}
