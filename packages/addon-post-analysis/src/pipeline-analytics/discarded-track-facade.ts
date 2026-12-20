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
  DiscardLabelCensusRow,
  ListDiscardedTracksInput,
  MediaFileInfo,
  RecentDiscardedTracksPage,
  RecentDiscardedTracksQuery,
} from '@dominevo/types'
import { DISCARDED_TRACK_OWNER_KIND, type MediaStore } from './store/media-store.js'
import { toWireMediaFileInfo } from './media-file-url.js'
import type { DiscardedTrackStore } from './store/discarded-track-store.js'
import { stampZoneNames } from './zone-name-stamp.js'
import type { ZoneCatalogueCache } from './zone-catalogue-cache.js'

export interface DiscardedTrackFacadeDeps {
  readonly store: () => DiscardedTrackStore | null
  readonly mediaStore: () => MediaStore | null
  readonly eventMediaPathPrefix: () => string
  readonly zoneCatalogue: () => ZoneCatalogueCache | null
  readonly now: () => number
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
  }): Promise<DiscardedTrack | null> {
    const store = this.deps.store()
    if (store === null) return null
    return store.setLabel(input.deviceId, input.trackId, input.label, this.deps.now())
  }

  async getDiscardLabelCensus(): Promise<readonly DiscardLabelCensusRow[]> {
    return (await this.deps.store()?.labelCensus()) ?? []
  }
}
