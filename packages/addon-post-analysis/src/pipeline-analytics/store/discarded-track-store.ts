/**
 * Discarded tracks (planning#1377): a birth the confirmation gate retracted and
 * the reduction kept for the operator to review.
 *
 * A record kind of its own (`discarded-tracks`), NOT the tracks table, so a
 * retracted birth can never reach the historical feed, the vector index or a
 * track cascade. The body is the very `Track` plus `discard`, so every consumer
 * of a track reads a discarded one with the same fields.
 *
 * Retention is two windows on ONE kind: a notified record and a record labelled
 * `was-real` follow the camera's track window, the rest follow
 * `discardedRetentionDays`; non-notified records are also capped per camera. A
 * LABELLED record is kept at least {@link DISCARD_LABELLED_KEEP_MS} whatever its
 * window, with a cap of its own: the threshold report counts labels.
 * Media is owned by the record (`discarded-track` owner kind) and leaves with
 * it — this store returns the trackIds it removed so the caller deletes theirs.
 */
import type {
  DiscardedTrack,
  DiscardLabel,
  RecordKindHandle,
  RecordsAccess,
  TrackZoneFilter,
} from '@dominevo/types'
import { DISCARD_MAX_PER_DEVICE, type RecentDiscard } from '../birth/discard-reduction.js'
import { pipelineAnalyticsRecordKinds } from '../record-kinds.js'
import { positionsIntersectZone } from './zone-geometry.js'

/** The record id: a track id is only unique per camera. */
export function discardedRecordId(deviceId: number, trackId: string): string {
  return `${deviceId}:${trackId}`
}

/** A labelled record is kept this long from the last sighting. */
export const DISCARD_LABELLED_KEEP_MS = 90 * 86_400_000
/** Labelled non-notified records kept per camera, oldest out. */
export const DISCARD_LABELLED_MAX_PER_DEVICE = 200

/** One page of a device's records is read at this size when walking them. */
const WALK_PAGE = 500

export interface DiscardedListQuery {
  readonly deviceId: number
  readonly since?: number
  readonly until?: number
  readonly limit: number
  readonly classes?: readonly string[]
  readonly notifiedOnly?: boolean
  /** The trajectory must intersect it; a record whose frame size is unknown passes, as for tracks. */
  readonly zone?: TrackZoneFilter
}

export interface DiscardedSweepInput {
  readonly deviceId: number
  /** The camera's track window cutoff; `null` = notified and was-real rows are kept. */
  readonly trackCutoffMs: number | null
  /** The discarded window cutoff; `null` = the rest are kept. */
  readonly discardedCutoffMs: number | null
  /** A labelled record older than this AND than its own window goes. */
  readonly labelledCutoffMs: number
}

/** Whether a record follows the track window (true) or the discarded one. */
export function followsTrackWindow(track: DiscardedTrack): boolean {
  return track.discard.notified || track.discard.label === 'was-real'
}

/** Told the `was-real` records that left, so the pictures they put in the retraining set stay. */
export type RealDiscardsRemoved = (tracks: readonly DiscardedTrack[]) => Promise<void>

export class DiscardedTrackStore {
  private constructor(
    private readonly kind: RecordKindHandle<DiscardedTrack>,
    private readonly onRealRemoved?: RealDiscardsRemoved,
  ) {}

  static of(
    records: Pick<RecordsAccess, 'kind'>,
    onRealRemoved?: RealDiscardsRemoved,
  ): DiscardedTrackStore {
    return new DiscardedTrackStore(
      records.kind(pipelineAnalyticsRecordKinds['discarded-tracks']),
      onRealRemoved,
    )
  }

  async put(track: DiscardedTrack): Promise<void> {
    await this.kind.put({
      id: discardedRecordId(track.deviceId, track.trackId),
      deviceId: track.deviceId,
      at: track.lastSeen,
      data: track,
    })
  }

  async get(deviceId: number, trackId: string): Promise<DiscardedTrack | null> {
    const row = await this.kind.get(discardedRecordId(deviceId, trackId))
    return row === null ? null : row.data
  }

  /** The records a new discard may collapse into: this camera, from `sinceMs` on. */
  async recentFor(deviceId: number, sinceMs: number): Promise<readonly RecentDiscard[]> {
    const page = await this.kind.query({
      deviceId,
      atFrom: sinceMs,
      order: 'at',
      desc: true,
      limit: WALK_PAGE,
    })
    return page.records.map((row) => ({
      trackId: row.data.trackId,
      className: row.data.className,
      cell: row.data.discard.cell,
      lastSeen: row.data.lastSeen,
      notified: row.data.discard.notified,
      ...(row.data.discard.bestScore !== undefined
        ? { bestScore: row.data.discard.bestScore }
        : {}),
    }))
  }

  /** One camera, newest first. */
  async list(query: DiscardedListQuery): Promise<readonly DiscardedTrack[]> {
    const out: DiscardedTrack[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        deviceId: query.deviceId,
        ...(query.since !== undefined ? { atFrom: query.since } : {}),
        ...(query.until !== undefined ? { atTo: query.until } : {}),
        order: 'at',
        desc: true,
        limit: WALK_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) {
        if (matchesQuery(row.data, query)) out.push(row.data)
        if (out.length >= query.limit) return out
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  /**
   * Set or clear the operator's label. `null` when the record does not exist.
   * A label moves the record between retention windows, which is why it is
   * stamped here and not left to the caller.
   */
  async setLabel(
    deviceId: number,
    trackId: string,
    label: DiscardLabel | null,
    nowMs: number,
  ): Promise<DiscardedTrack | null> {
    const id = discardedRecordId(deviceId, trackId)
    const row = await this.kind.get(id)
    if (row === null) return null
    const { label: _drop, labelledAt: _dropAt, ...rest } = row.data.discard
    const next: DiscardedTrack = {
      ...row.data,
      discard: label === null ? rest : { ...rest, label, labelledAt: nowMs },
    }
    await this.kind.put({ id, deviceId, at: row.data.lastSeen, data: next }, { ifRev: row.rev })
    return next
  }

  /**
   * Age out one camera's records on the two windows, then hold it to its caps.
   * Returns the trackIds that left, so their media can follow.
   */
  async sweep(input: DiscardedSweepInput): Promise<readonly string[]> {
    const expired: DiscardedTrack[] = []
    await this.walk(input.deviceId, (track) => {
      const window = followsTrackWindow(track) ? input.trackCutoffMs : input.discardedCutoffMs
      const cutoff =
        window === null || track.discard.label === undefined
          ? window
          : Math.min(window, input.labelledCutoffMs)
      if (cutoff !== null && track.lastSeen < cutoff) expired.push(track)
    })
    const aged = await this.remove(expired)
    return [...aged, ...(await this.trim(input.deviceId))]
  }

  /**
   * Hold one camera's non-notified records to their caps, oldest out: the
   * unlabelled to `max`, the labelled to `maxLabelled`.
   */
  async trim(
    deviceId: number,
    max: number = DISCARD_MAX_PER_DEVICE,
    maxLabelled: number = DISCARD_LABELLED_MAX_PER_DEVICE,
  ): Promise<readonly string[]> {
    const unlabelled: DiscardedTrack[] = []
    const labelled: DiscardedTrack[] = []
    await this.walk(deviceId, (track) => {
      if (track.discard.notified) return
      ;(track.discard.label === undefined ? unlabelled : labelled).push(track)
    })
    const over = (rows: DiscardedTrack[], cap: number): readonly DiscardedTrack[] =>
      [...rows].sort((a, b) => a.lastSeen - b.lastSeen).slice(0, Math.max(0, rows.length - cap))
    return this.remove([...over(unlabelled, max), ...over(labelled, maxLabelled)])
  }

  /** Every record of a removed camera. Returns the trackIds that left. */
  async removeDevice(deviceId: number): Promise<readonly string[]> {
    const all: DiscardedTrack[] = []
    await this.walk(deviceId, (track) => all.push(track))
    return this.remove(all)
  }

  /** Rows per camera, for the removal census. */
  async countByDevice(): Promise<ReadonlyMap<number, number>> {
    const groups = await this.kind.aggregate({ op: 'count', groupBy: 'deviceId' })
    const out = new Map<number, number>()
    for (const group of groups) {
      if (typeof group.group === 'number' && group.value !== null) out.set(group.group, group.value)
    }
    return out
  }

  /** Every record of one camera, for the report and the labelling queue. */
  async recordsOf(deviceId: number): Promise<readonly DiscardedTrack[]> {
    const all: DiscardedTrack[] = []
    await this.walk(deviceId, (track) => all.push(track))
    return all
  }

  private async remove(tracks: readonly DiscardedTrack[]): Promise<readonly string[]> {
    if (tracks.length === 0) return []
    await this.kind.deleteMany(tracks.map((t) => discardedRecordId(t.deviceId, t.trackId)))
    const real = tracks.filter((t) => t.discard.label === 'was-real')
    if (real.length > 0) await this.onRealRemoved?.(real)
    return tracks.map((t) => t.trackId)
  }

  private async walk(deviceId: number, visit: (track: DiscardedTrack) => void): Promise<void> {
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        deviceId,
        order: 'at',
        limit: WALK_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) visit(row.data)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
  }
}

function matchesQuery(track: DiscardedTrack, query: DiscardedListQuery): boolean {
  if (query.notifiedOnly === true && !track.discard.notified) return false
  if (query.classes !== undefined && query.classes.length > 0) {
    if (!query.classes.includes(track.className)) return false
  }
  if (query.zone !== undefined) {
    if (!positionsIntersectZone(track.positions, track.frameWidth, track.frameHeight, query.zone)) {
      return false
    }
  }
  return true
}
