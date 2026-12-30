/**
 * The delivery index of the app push (planning#1285 S3): what a phone holding its device
 * credential may open of ONE delivery, by the opaque `dlv_` reference the push names.
 *
 * Each delivery gets ONE reference when it is first registered (planning#1404): the only thing
 * about a delivery that ever leaves the hub in a path. It maps the reference to the internal
 * delivery id, the person the delivery was addressed to, the camera it is about and its media
 * (`<kind>` to an artifact id in the hub store). The bytes stay in the store; this only says
 * whose they are. The reference is persisted with the row, so a restart keeps it, and a lookup
 * is a map read, never a scan.
 *
 * It reads from memory and is persisted behind each registration (`DeliveryIndexStore`, a records
 * kind): a restart re-reads it with {@link NcDeliveryIndex.hydrate}, so a push opened hours later
 * still finds its media and its live view (planning#1384). Before hydrate has answered, or with no
 * store, a lookup answers `unknown`. Entries live 24 h, because a notification is re-opened from
 * the Notification Center hours later, and the oldest goes first past {@link DELIVERY_INDEX_MAX}.
 */
import {
  isDeliveryRef,
  mintDeliveryRef,
  type CamProfile,
  type IScopedLogger,
  type NcLiveTransport,
} from '@dominevo/types'
import { isGroupPostDelivery } from './content-set.js'
import type { DeliveryIndexStore, PersistedDelivery } from './delivery-index-store.js'

/**
 * How long a delivery stays openable: its attachments AND its live view (one window, so the two
 * can never disagree about how old a notification may be).
 */
export const DELIVERY_INDEX_TTL_MS = 24 * 3600_000
export const DELIVERY_INDEX_MAX = 2000
/** The same for the posts into groups, counted apart: they never drop a delivery of the centre. */
export const DELIVERY_INDEX_POSTS_MAX = 500

const SHARES = [
  { posts: false, most: DELIVERY_INDEX_MAX },
  { posts: true, most: DELIVERY_INDEX_POSTS_MAX },
] as const

/** What goes to bring each share within its own bound, oldest first; never one that asks. */
function overShares<T extends { readonly record: DeliveryRecord }>(
  held: readonly T[],
): readonly T[] {
  return SHARES.flatMap(({ posts, most }) => {
    const own = held.filter(({ record }) => isGroupPostDelivery(record.deliveryId) === posts)
    const evictable = own.filter(({ record }) => record.asks !== true)
    return evictable.slice(0, Math.max(0, own.length - most))
  })
}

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

/** What a caller registers: everything of a record but the reference the index mints. */
export interface DeliveryRegistration {
  readonly deliveryId: string
  /** The person the delivery was addressed to: the only one its media opens for. */
  readonly ownerUserId: string
  /** The camera the delivery is about; absent for a system notification. */
  readonly cameraDeviceId?: number
  /**
   * The cameras each owner was offered a live view of, by owner, first one first (D1321): members
   * of a group may see different cameras. Absent = the one camera of the delivery.
   */
  readonly liveCameras?: Readonly<Record<string, readonly number[]>>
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
  /**
   * The review set (the frozen frame, boxes and zones) the push's correction bar answers on
   * (planning#1499). Frozen when the push is sent; a later registration of the delivery keeps it.
   */
  readonly reviewSetId?: string
  /**
   * The frozen content the push's app area is drawn from (planning#1502). Frozen when the push is
   * sent; a later registration of the delivery keeps it.
   */
  readonly contentId?: string
  /**
   * The content carries a question (planning#1504): the phone keeps the answers it could not
   * send and deletes them when told `expired`, so this delivery is never trimmed by the cap
   * during its 24 h. How many exist is bounded by the raise limits. A later registration keeps it.
   * Also set for a delivery that offers choice buttons: a tap on one is answered on it, and
   * must not be refused because a cap dropped it.
   */
  readonly asks?: boolean
  /**
   * The reference the push was already given by whoever made it (a post into a group). Used only
   * on the first registration; absent = the index mints one.
   */
  readonly ref?: string
}

/** A held delivery: its registration and the one opaque reference the phone names it by. */
export interface DeliveryRecord extends DeliveryRegistration {
  readonly ref: string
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
  | {
      readonly ok: false
      readonly reason: DeliveryRefusal
      readonly cameraDeviceId?: number
      /**
       * Only beside `expired`: the delivery was dropped by the cap BEFORE its day was over, so
       * the hub no longer knows what it carried. A plane whose `expired` makes a client delete
       * something answers "cannot know" for it.
       */
      readonly lost?: true
    }

/** The internal delivery id a reference names, or why it names none (no ownership check). */
export type DeliveryIdResolution =
  | { readonly ok: true; readonly deliveryId: string }
  | { readonly ok: false; readonly reason: 'unknown' | 'expired' }

/** What a hydrate read and kept; the caller logs it (a restart that loaded 0 is worth a line). */
export interface DeliveryHydration {
  readonly loaded: number
  readonly expired: number
  readonly evicted: number
}

/** What is remembered of a delivery that is no longer held. */
interface GoneDelivery {
  readonly owners: ReadonlySet<string>
  readonly cameraDeviceId: number | undefined
  /** Set for one the cap dropped: until this instant it had not aged, it was lost. */
  readonly lostUntil?: number
}

interface Held {
  readonly record: DeliveryRecord
  /** Everyone the delivery was addressed to: a group's members each own it for their own view. */
  readonly owners: ReadonlySet<string>
  readonly registeredAt: number
  readonly expiresAt: number
}

function liveFieldsOf(
  record: DeliveryRegistration,
): Pick<DeliveryRecord, 'liveTransport' | 'liveProfile'> {
  return {
    ...(record.liveTransport !== undefined ? { liveTransport: record.liveTransport } : {}),
    ...(record.liveProfile !== undefined ? { liveProfile: record.liveProfile } : {}),
  }
}

/** Every owner's cameras; the latest registration of an owner that names them wins. */
function liveCamerasFieldOf(
  earlier: DeliveryRegistration,
  record: DeliveryRegistration,
): Pick<DeliveryRecord, 'liveCameras'> {
  if (earlier.liveCameras === undefined && record.liveCameras === undefined) return {}
  return { liveCameras: { ...earlier.liveCameras, ...record.liveCameras } }
}

function reviewFieldOf(record: DeliveryRegistration): Pick<DeliveryRecord, 'reviewSetId'> {
  return record.reviewSetId === undefined ? {} : { reviewSetId: record.reviewSetId }
}

function contentFieldOf(record: DeliveryRegistration): Pick<DeliveryRecord, 'contentId'> {
  return record.contentId === undefined ? {} : { contentId: record.contentId }
}

function asksFieldOf(...records: readonly DeliveryRegistration[]): Pick<DeliveryRecord, 'asks'> {
  return records.some((record) => record.asks === true) ? { asks: true } : {}
}

export class NcDeliveryIndex {
  /** The held deliveries, by internal delivery id. */
  private readonly entries = new Map<string, Held>()
  /** The reference of each held delivery to its internal id: the lookup a phone's path takes. */
  private readonly byRef = new Map<string, string>()
  /**
   * References that were held and are gone (with whose they were and the camera they were about,
   * when it had one), so a late lookup by an owner says `expired` and not `unknown`, and its log
   * line can name the camera. A stranger is judged first and never learns that a reference existed.
   */
  private readonly gone = new Map<string, GoneDelivery>()
  /** Whether a hydrate ran to its end over a store that answered. */
  private hydrated = false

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

  /** The write a bounded wait gave up on, while it is still in flight. */
  private hungWrite: Promise<void> | null = null

  /**
   * {@link settled}, for at most `ms`: `false` when the store did not take the registrations in
   * time. While that write is still in flight no later caller waits again, so one write that
   * hangs costs one wait, not one per push.
   */
  async settledWithin(ms: number): Promise<boolean> {
    if (this.hungWrite !== null) return false
    const write = this.settled()
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
    })
    const done = await Promise.race([write.then((): true => true), late])
    clearTimeout(timer)
    if (!done) {
      this.hungWrite = write
      void write.then(() => {
        this.hungWrite = null
      })
    }
    return done
  }

  /**
   * Whether the deliveries of before a restart are in: only once a store is attached, it
   * answered a read, and a hydrate ran to its end. An index with no store yet, or whose hydrate
   * threw, has read nothing. While false, a reference this index does not know may be one it
   * has not read yet, and must not be answered `unknown`.
   */
  isRead(): boolean {
    return this.store?.hasAnswered() === true && this.hydrated
  }

  /**
   * Resolves once every registration made so far has been handed to the store (a failed write
   * is logged by the store and still resolves). A sender that must not let a push leave before
   * its delivery is stored waits here. Never rejects.
   */
  settled(): Promise<void> {
    return this.store?.settled() ?? Promise.resolve()
  }

  /**
   * Re-read the stored deliveries after a restart. Expired rows are dropped (and remembered as
   * `expired`), the newest of each share are kept, and anything registered while the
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
        this.forget(row.record.ref, new Set(row.owners), row.record.cameraDeviceId)
        this.store.remove(row.record.deliveryId)
        continue
      }
      live.push(row)
    }
    live.sort((a, b) => a.registeredAt - b.registeredAt)
    const out = new Set(overShares(live))
    for (const row of out) {
      this.forget(row.record.ref, new Set(row.owners), row.record.cameraDeviceId, row.expiresAt)
      this.store.remove(row.record.deliveryId)
    }
    const evicted = out.size
    const kept = live.filter((row) => !out.has(row))
    const fresh = new Map(this.entries)
    this.entries.clear()
    this.byRef.clear()
    for (const row of kept) {
      this.entries.set(row.record.deliveryId, {
        record: row.record,
        owners: new Set(row.owners),
        registeredAt: row.registeredAt,
        expiresAt: row.expiresAt,
      })
      this.byRef.set(row.record.ref, row.record.deliveryId)
    }
    for (const [id, held] of fresh) {
      this.entries.delete(id)
      this.entries.set(id, held)
      this.byRef.set(held.record.ref, id)
    }
    this.trim()
    this.hydrated = this.store.hasAnswered()
    this.logger?.info('delivery index loaded', {
      meta: { loaded: this.entries.size, expired, evicted },
    })
    return { loaded: this.entries.size, expired, evicted }
  }

  /**
   * Register a delivery and return its reference: minted on the first registration, the same one
   * on every later registration of that delivery (a group's next member, a retry, the media after
   * the live view), and kept across a restart.
   */
  register(registration: DeliveryRegistration): string {
    const at = this.now()
    this.purge(at)
    // A second registration adds its owner and keeps the media already named.
    const earlier = this.entries.get(registration.deliveryId)
    this.entries.delete(registration.deliveryId)
    const ref = earlier?.record.ref ?? registration.ref ?? mintDeliveryRef()
    const record: DeliveryRecord = { ...registration, ref }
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
              ...liveCamerasFieldOf(earlier.record, record),
              ...reviewFieldOf(record.reviewSetId === undefined ? earlier.record : record),
              ...contentFieldOf(record.contentId === undefined ? earlier.record : record),
              ...asksFieldOf(earlier.record, record),
            },
      owners: new Set([...(earlier?.owners ?? []), record.ownerUserId]),
      registeredAt: earlier?.registeredAt ?? at,
      expiresAt: at + DELIVERY_INDEX_TTL_MS,
    }
    this.entries.set(record.deliveryId, held)
    this.byRef.set(ref, record.deliveryId)
    this.persist(held)
    this.trim()
    return ref
  }

  /** Files made after the delivery left join the ones it names. A delivery no longer held is left so. */
  addMedia(deliveryId: string, media: readonly DeliveryMediaItem[]): void {
    const held = this.entries.get(deliveryId)
    if (held === undefined) return
    const known = new Set(held.record.media.map((item) => item.artifactId))
    const added = media.filter((item) => !known.has(item.artifactId))
    if (added.length === 0) return
    const next: Held = {
      ...held,
      record: { ...held.record, media: [...held.record.media, ...added] },
    }
    this.entries.set(deliveryId, next)
    this.persist(next)
  }

  /** The reference of a held delivery, by its internal id; undefined when the index holds none. */
  refOf(deliveryId: string): string | undefined {
    const held = this.entries.get(deliveryId)
    return held === undefined || held.expiresAt <= this.now() ? undefined : held.record.ref
  }

  /**
   * The internal delivery id a reference names, with NO ownership check: for a caller that has
   * already been authorised by something else (a typed action holds a signed capability).
   */
  deliveryIdOf(ref: string): DeliveryIdResolution {
    const id = this.byRef.get(ref)
    const held = id === undefined ? undefined : this.entries.get(id)
    if (id === undefined || held === undefined) {
      return { ok: false, reason: this.gone.has(ref) ? 'expired' : 'unknown' }
    }
    if (held.expiresAt <= this.now()) {
      this.drop(id, held)
      return { ok: false, reason: 'expired' }
    }
    return { ok: true, deliveryId: id }
  }

  /** The record when `userId` is who it was addressed to; a typed refusal otherwise. */
  lookup(ref: string, userId: string): DeliveryLookup {
    const deliveryId = isDeliveryRef(ref) ? this.byRef.get(ref) : undefined
    const held = deliveryId === undefined ? undefined : this.entries.get(deliveryId)
    if (deliveryId === undefined || held === undefined) {
      const gone = this.gone.get(ref)
      if (gone === undefined) return { ok: false, reason: 'unknown' }
      // Ownership is judged before expiry: a stranger is told `not-owner` (404 unknown on the wire).
      const owner = gone.owners.has(userId)
      return {
        ok: false,
        reason: owner ? 'expired' : 'not-owner',
        ...(gone.cameraDeviceId === undefined ? {} : { cameraDeviceId: gone.cameraDeviceId }),
        ...(owner && gone.lostUntil !== undefined && gone.lostUntil > this.now()
          ? { lost: true as const }
          : {}),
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
    if (held.expiresAt <= this.now()) {
      this.drop(deliveryId, held)
      return {
        ok: false,
        reason: 'expired',
        ...(cameraDeviceId === undefined ? {} : { cameraDeviceId }),
      }
    }
    return { ok: true, record: held.record, ageMs: this.now() - held.registeredAt }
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

  /**
   * The oldest of a share goes first past its bound, but never one that asks: it stays for its
   * 24 h and leaves by age only.
   */
  private trim(): void {
    // The smallest bound: below it no share can be over its own.
    if (this.entries.size <= DELIVERY_INDEX_POSTS_MAX) return
    for (const held of overShares([...this.entries.values()])) {
      this.drop(held.record.deliveryId, held, held.expiresAt)
    }
  }

  /** `lostUntil`: set when the cap drops a delivery that has not aged. */
  private drop(id: string, held: Held, lostUntil?: number): void {
    this.entries.delete(id)
    this.byRef.delete(held.record.ref)
    this.forget(held.record.ref, held.owners, held.record.cameraDeviceId, lostUntil)
    this.store?.remove(id)
  }

  private forget(
    ref: string,
    owners: ReadonlySet<string>,
    cameraDeviceId: number | undefined,
    lostUntil?: number,
  ): void {
    this.byRef.delete(ref)
    this.gone.set(ref, {
      owners,
      cameraDeviceId,
      ...(lostUntil === undefined ? {} : { lostUntil }),
    })
    if (this.gone.size > DELIVERY_INDEX_MAX + DELIVERY_INDEX_POSTS_MAX) {
      const oldest = this.gone.keys().next().value
      if (oldest !== undefined) this.gone.delete(oldest)
    }
  }
}
