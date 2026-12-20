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
 * `discardedRetentionDays`; non-notified records are also capped per camera.
 * Media is owned by the record (`discarded-track` owner kind) and leaves with
 * it — this store returns the trackIds it removed so the caller deletes theirs.
 */
import type {
  DiscardedTrack,
  DiscardLabel,
  DiscardLabelCensusRow,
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
}

/** Whether a record follows the track window (true) or the discarded one. */
export function followsTrackWindow(track: DiscardedTrack): boolean {
  return track.discard.notified || track.discard.label === 'was-real'
}

export class DiscardedTrackStore {
  private constructor(private readonly kind: RecordKindHandle<DiscardedTrack>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): DiscardedTrackStore {
    return new DiscardedTrackStore(records.kind(pipelineAnalyticsRecordKinds['discarded-tracks']))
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
   * Age out one camera's records on the two windows. Returns the trackIds that
   * left, so their media can follow.
   */
  async sweep(input: DiscardedSweepInput): Promise<readonly string[]> {
    const expired: DiscardedTrack[] = []
    await this.walk(input.deviceId, (track) => {
      const cutoff = followsTrackWindow(track) ? input.trackCutoffMs : input.discardedCutoffMs
      if (cutoff !== null && track.lastSeen < cutoff) expired.push(track)
    })
    return this.remove(expired)
  }

  /** Hold one camera's non-notified records to `max`, oldest out. */
  async trim(deviceId: number, max: number = DISCARD_MAX_PER_DEVICE): Promise<readonly string[]> {
    const capped: DiscardedTrack[] = []
    await this.walk(deviceId, (track) => {
      if (!track.discard.notified && track.discard.label === undefined) capped.push(track)
    })
    if (capped.length <= max) return []
    const oldestFirst = [...capped].sort((a, b) => a.lastSeen - b.lastSeen)
    return this.remove(oldestFirst.slice(0, capped.length - max))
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

  /**
   * Labels per camera, for the retrain census. Walks EVERY record of every camera that holds one
   * (O(all discards)), so it is for the census and report, never a per-frame or per-render read.
   * A collapsed record counts once, whatever its `collapsedCount`: the census counts records the
   * operator can label, not the repeats folded into them.
   */
  async labelCensus(): Promise<readonly DiscardLabelCensusRow[]> {
    const rows: DiscardLabelCensusRow[] = []
    for (const deviceId of (await this.countByDevice()).keys()) {
      let wasReal = 0
      let correctDiscard = 0
      let unlabelled = 0
      let marginSum = 0
      let measured = 0
      await this.walk(deviceId, (track) => {
        const { label, bestScore, appliedMinConfidence } = track.discard
        if (label === 'correct-discard') correctDiscard += 1
        else if (label === undefined) unlabelled += 1
        else {
          wasReal += 1
          if (bestScore !== undefined && appliedMinConfidence !== undefined) {
            marginSum += appliedMinConfidence - bestScore
            measured += 1
          }
        }
      })
      rows.push({
        deviceId,
        wasReal,
        correctDiscard,
        unlabelled,
        wasRealMeanMargin: measured === 0 ? null : marginSum / measured,
      })
    }
    return rows
  }

  private async remove(tracks: readonly DiscardedTrack[]): Promise<readonly string[]> {
    if (tracks.length === 0) return []
    await this.kind.deleteMany(tracks.map((t) => discardedRecordId(t.deviceId, t.trackId)))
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
