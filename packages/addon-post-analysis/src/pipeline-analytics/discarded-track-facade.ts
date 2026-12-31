/**
 * The discarded-track cap methods (planning#1377): the same shape the track
 * reads answer, from the `discarded-tracks` store.
 *
 * Every row is a full `Track` plus `discard`, so a consumer that knows tracks
 * reads these unchanged. The inputs are the track reads' without `projection`,
 * `includeStationary` and `excludeSources`, which cannot apply to a discarded
 * track; every field that remains takes effect.
 */
import type {
  DiscardedTrack,
  DiscardLabel,
  DiscardReportRow,
  IScopedLogger,
  LabelledDiscardedTrack,
  ListDiscardedTracksInput,
  MediaFileInfo,
  RecentDiscardedTracksPage,
  RecentDiscardedTracksQuery,
} from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import type { GateBarInForce } from './discard-bar-proposal.js'
import {
  buildDiscardLabelQueue,
  buildDiscardReport,
  type DiscardReportDeps,
} from './discarded-track-report.js'
import { toWireMediaFileInfo } from './media-file-url.js'
import type { DiscardPicturePort } from './retrain/discard-picture.js'
import type { DiscardedTrackStore } from './store/discarded-track-store.js'
import { DISCARDED_TRACK_OWNER_KIND, type MediaStore } from './store/media-store.js'
import type { ZoneCatalogueCache } from './zone-catalogue-cache.js'
import { stampZoneNames } from './zone-name-stamp.js'

export interface DiscardedTrackFacadeDeps {
  readonly store: () => DiscardedTrackStore | null
  readonly mediaStore: () => Pick<MediaStore, 'listInfoByOwner' | 'deleteForOwner'> | null
  readonly eventMediaPathPrefix: () => string
  readonly zoneCatalogue: () => ZoneCatalogueCache | null
  readonly now: () => number
  /** `null` while the retrain stores are not open. */
  readonly picture: () => DiscardPicturePort | null
  /** The camera's gate settings, read fresh. THROWS when they cannot be read. */
  readonly gateSettings: (deviceId: number) => Promise<GateBarInForce>
  readonly logger: IScopedLogger
}

const DEFAULT_LIMIT = 200

function encodeCursor(track: DiscardedTrack): string {
  return Buffer.from(JSON.stringify([track.lastSeen, track.trackId])).toString('base64url')
}

function decodeCursor(cursor: string): { lastSeen: number; trackId: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(parsed) && typeof parsed[0] === 'number' && typeof parsed[1] === 'string') {
      return { lastSeen: parsed[0], trackId: parsed[1] }
    }
  } catch {
    // An unreadable cursor reads as the first page.
  }
  return null
}

/** (`lastSeen` DESC, `trackId` DESC), the order the track feed uses. */
function newestFirst(a: DiscardedTrack, b: DiscardedTrack): number {
  return b.lastSeen - a.lastSeen || (a.trackId < b.trackId ? 1 : a.trackId > b.trackId ? -1 : 0)
}

export class DiscardedTrackFacade {
  /** Labels of one record are applied one at a time, or a quick second answer races the first. */
  private readonly labelling = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: DiscardedTrackFacadeDeps) {}

  private async withZoneNames(
    tracks: readonly DiscardedTrack[],
  ): Promise<readonly DiscardedTrack[]> {
    const cache = this.deps.zoneCatalogue()
    const zoned = tracks.filter((t) => t.zonesVisited.length > 0)
    if (cache === null || zoned.length === 0) return tracks
    await cache.ensure(zoned.map((t) => t.deviceId))
    return tracks.map((track) => {
      const [named] = stampZoneNames([track], (deviceId) => cache.lookup(deviceId))
      return named?.zoneNames === undefined ? track : { ...track, zoneNames: named.zoneNames }
    })
  }

  async listDiscardedTracks(input: ListDiscardedTracksInput): Promise<readonly DiscardedTrack[]> {
    const store = this.deps.store()
    if (store === null) return []
    const rows = await store.list({
      deviceId: input.deviceId,
      ...(input.since !== undefined ? { since: input.since } : {}),
      ...(input.until !== undefined ? { until: input.until } : {}),
      limit: input.limit ?? DEFAULT_LIMIT,
      ...(input.classes !== undefined ? { classes: input.classes } : {}),
      ...(input.zone !== undefined ? { zone: input.zone } : {}),
      ...(input.notifiedOnly !== undefined ? { notifiedOnly: input.notifiedOnly } : {}),
    })
    return this.withZoneNames(rows)
  }

  async listRecentDiscardedTracks(
    input: RecentDiscardedTracksQuery,
  ): Promise<RecentDiscardedTracksPage> {
    const store = this.deps.store()
    if (store === null || input.deviceIds.length === 0) return { tracks: [], nextCursor: null }
    const limit = input.limit
    const position = input.cursor === undefined ? null : decodeCursor(input.cursor)
    const until =
      position === null
        ? input.until
        : Math.min(input.until ?? Number.POSITIVE_INFINITY, position.lastSeen)
    const merged: DiscardedTrack[] = []
    for (const deviceId of input.deviceIds) {
      const rows = await store.list({
        deviceId,
        ...(input.since !== undefined ? { since: input.since } : {}),
        ...(until !== undefined ? { until } : {}),
        // One past the page, per device: enough to know whether another page exists.
        limit: limit + 1,
        ...(input.classes !== undefined ? { classes: input.classes } : {}),
        ...(input.zone !== undefined ? { zone: input.zone } : {}),
        ...(input.notifiedOnly !== undefined ? { notifiedOnly: input.notifiedOnly } : {}),
      })
      for (const row of rows) {
        const behind =
          position === null ||
          row.lastSeen < position.lastSeen ||
          (row.lastSeen === position.lastSeen && row.trackId < position.trackId)
        if (behind) merged.push(row)
      }
    }
    merged.sort(newestFirst)
    const page = merged.slice(0, limit)
    const last = page[page.length - 1]
    return {
      tracks: await this.withZoneNames(page),
      nextCursor: merged.length > limit && last !== undefined ? encodeCursor(last) : null,
    }
  }

  async getDiscardedTrack(input: {
    deviceId: number
    trackId: string
  }): Promise<DiscardedTrack | null> {
    const track = (await this.deps.store()?.get(input.deviceId, input.trackId)) ?? null
    if (track === null) return null
    const [named] = await this.withZoneNames([track])
    return named ?? track
  }

  async listDiscardedTrackMedia(input: {
    trackId: string
    deviceId: number
  }): Promise<readonly MediaFileInfo[]> {
    const mediaStore = this.deps.mediaStore()
    if (mediaStore === null) return []
    const rows = await mediaStore.listInfoByOwner(
      DISCARDED_TRACK_OWNER_KIND,
      input.trackId,
      input.deviceId,
    )
    const prefix = this.deps.eventMediaPathPrefix()
    return rows.map((row) => toWireMediaFileInfo(row, prefix))
  }

  async labelDiscardedTrack(input: {
    deviceId: number
    trackId: string
    label: DiscardLabel | null
  }): Promise<LabelledDiscardedTrack | null> {
    const key = `${input.deviceId}:${input.trackId}`
    const before = this.labelling.get(key) ?? Promise.resolve()
    const run = before.catch(() => undefined).then(() => this.applyLabel(input))
    this.labelling.set(key, run)
    try {
      return await run
    } finally {
      if (this.labelling.get(key) === run) this.labelling.delete(key)
    }
  }

  /** The label is saved first: what happens to the picture never takes it back. */
  private async applyLabel(input: {
    deviceId: number
    trackId: string
    label: DiscardLabel | null
  }): Promise<LabelledDiscardedTrack | null> {
    const { deviceId, trackId, label } = input
    const store = this.deps.store()
    if (store === null) return null
    const saved = await store.setLabel(deviceId, trackId, label, this.deps.now())
    if (saved === null) return null
    const retrainPicture = await this.movePicture(saved, label)
    const removed = await store.trim(deviceId)
    if (removed.length > 0) {
      await this.deps.mediaStore()?.deleteForOwner(DISCARDED_TRACK_OWNER_KIND, removed)
      this.deps.logger.info('discarded tracks over the per-camera cap removed', {
        tags: { deviceId },
        meta: { removed: removed.length },
      })
    }
    return { ...saved, retrainPicture }
  }

  private async movePicture(
    track: DiscardedTrack,
    label: DiscardLabel | null,
  ): Promise<LabelledDiscardedTrack['retrainPicture']> {
    const { deviceId, trackId } = track
    const picture = this.deps.picture()
    const failed = label === 'was-real' ? 'unavailable' : 'none'
    if (picture === null) {
      this.deps.logger.warn('discard label saved, the retraining set is not open', {
        tags: { deviceId },
        meta: { trackId, label },
      })
      return failed
    }
    try {
      return label === 'was-real'
        ? await picture.add(track)
        : await picture.withdraw(deviceId, trackId)
    } catch (err) {
      this.deps.logger.warn('discard label saved, the retraining picture did not move', {
        tags: { deviceId },
        meta: { trackId, label, error: errMsg(err) },
      })
      return failed
    }
  }

  private reportDeps(): DiscardReportDeps {
    const store = this.deps.store()
    const mediaStore = this.deps.mediaStore()
    // An empty answer would read as "nothing was discarded".
    if (store === null || mediaStore === null) {
      throw new Error('discarded tracks: analytics stores unavailable')
    }
    return { store, mediaStore, gateSettings: this.deps.gateSettings, logger: this.deps.logger }
  }

  async getDiscardReport(input: {
    deviceId?: number | undefined
  }): Promise<readonly DiscardReportRow[]> {
    return buildDiscardReport(this.reportDeps(), input)
  }

  async listDiscardLabelQueue(input: {
    deviceId?: number | undefined
    limit: number
  }): Promise<readonly DiscardedTrack[]> {
    return buildDiscardLabelQueue(this.reportDeps(), input)
  }
}
