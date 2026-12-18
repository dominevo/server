/**
 * The delivery index of the app push (planning#1285 S3): what a phone holding its device
 * credential may open of ONE delivery, by the delivery id the push names.
 *
 * It maps `deliveryId` to the person the delivery was addressed to, the camera it is about and
 * its media (`<kind>` or `<kind>/<n>` to an artifact id on the shelf). The bytes stay on the
 * artifact shelf; this only says whose they are.
 *
 * It is in memory: a hub restart empties it, and the phone then shows the push without media
 * (every lookup answers `unknown`). Entries live 24 h, because a notification is re-opened from
 * the Notification Center hours later, and the oldest goes first past {@link DELIVERY_INDEX_MAX}.
 */
import type { CamProfile, NcLiveTransport } from '@dominevo/types'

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

interface Held {
  readonly record: DeliveryRecord
  /** Everyone the delivery was addressed to: a group's members each own it for their own view. */
  readonly owners: ReadonlySet<string>
  readonly registeredAt: number
  readonly expiresAt: number
}

/** The path a delivery's media travels under: `media/<deliveryId>/<kind>` or `.../<kind>/<n>`. */
export function deliveryMediaPaths(
  deliveryId: string,
  kinds: readonly DeliveryMediaKind[],
): readonly string[] {
  const totals = new Map<DeliveryMediaKind, number>()
  for (const kind of kinds) totals.set(kind, (totals.get(kind) ?? 0) + 1)
  const seen = new Map<DeliveryMediaKind, number>()
  return kinds.map((kind) => {
    const n = seen.get(kind) ?? 0
    seen.set(kind, n + 1)
    return (totals.get(kind) ?? 0) > 1
      ? `media/${deliveryId}/${kind}/${n}`
      : `media/${deliveryId}/${kind}`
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
  /** Ids that were held and are gone, so a late lookup says `expired` and not `unknown`. */
  private readonly gone = new Set<string>()

  constructor(private readonly now: () => number = Date.now) {}

  register(record: DeliveryRecord): void {
    const at = this.now()
    this.purge(at)
    // A second registration of one delivery (a group's next member, a retry, the media after
    // the live view) adds its owner and keeps the media already named.
    const earlier = this.entries.get(record.deliveryId)
    this.entries.delete(record.deliveryId)
    this.entries.set(record.deliveryId, {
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
    })
    while (this.entries.size > DELIVERY_INDEX_MAX) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
      this.forget(oldest)
    }
  }

  /** The record when `userId` is who it was addressed to; a typed refusal otherwise. */
  lookup(deliveryId: string, userId: string): DeliveryLookup {
    const held = this.entries.get(deliveryId)
    if (held === undefined) {
      return { ok: false, reason: this.gone.has(deliveryId) ? 'expired' : 'unknown' }
    }
    if (held.expiresAt <= this.now()) {
      this.entries.delete(deliveryId)
      this.forget(deliveryId)
      return { ok: false, reason: 'expired' }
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
      this.entries.delete(id)
      this.forget(id)
    }
  }

  private forget(id: string): void {
    this.gone.add(id)
    if (this.gone.size > DELIVERY_INDEX_MAX) {
      const oldest = this.gone.values().next().value
      if (oldest !== undefined) this.gone.delete(oldest)
    }
  }
}
