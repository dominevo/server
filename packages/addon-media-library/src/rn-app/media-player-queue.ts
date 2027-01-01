/**
 * media-player-queue — what the player's queue lists, pure: the films of a collection as rows, the
 * row that is playing with the place the player has reached, and where the list opens.
 */
import type { MediaCollection, MediaCollectionPart } from '@dominevo/types'
import { isHeld } from './media-collections.js'
import type { MediaSummaryRow } from './media-model.js'
import { EPISODE_THUMB, type EpisodeRowSize } from './media-series.js'
import { SPACING } from './media-tokens.js'

/** A row of the queue: the still of an episode row at two thirds, and no plot. */
const QUEUE_THUMB = {
  width: Math.round((EPISODE_THUMB.width * 2) / 3),
  height: Math.round((EPISODE_THUMB.height * 2) / 3),
} as const
export const QUEUE_ROW: EpisodeRowSize = {
  thumb: QUEUE_THUMB,
  height: QUEUE_THUMB.height + 2 * SPACING.lg,
  left: SPACING.xl,
  right: SPACING.xl,
}

/** A film of a collection the library holds, with the item that plays it. */
export interface QueueFilm {
  readonly itemId: string
  readonly part: MediaCollectionPart
}

/** The films of a collection that can be played, in its order; the others are not a queue. */
export function queueFilms(collection: MediaCollection): readonly QueueFilm[] {
  return collection.parts.flatMap((part) =>
    isHeld(part) && part.libraryItemId !== null ? [{ itemId: part.libraryItemId, part }] : [],
  )
}

/** A film has a queue when its collection holds another one to play. */
export function hasFilmQueue(collection: MediaCollection | null): boolean {
  return collection !== null && queueFilms(collection).length > 1
}

/** A film of the queue as a row of the list: its name, and whether it was watched. */
export function filmRow({ itemId, part }: QueueFilm): MediaSummaryRow {
  return {
    id: itemId,
    kind: 'movie',
    title: part.title,
    year: part.year,
    seriesId: null,
    seasonNumber: null,
    episodeNumber: null,
    posterPath: part.posterPath,
    addedAt: 0,
    durationMs: null,
    playable: true,
    progress:
      part.state === 'watched'
        ? { itemId, positionMs: 0, durationMs: 0, updatedAt: 0, watched: true }
        : null,
  }
}

export interface PlayingPlace {
  readonly positionMs: number
  /** 0 while the length is not known. */
  readonly durationMs: number
}

/** The row of what plays follows the picture in steps of this much: a bar that short shows no less. */
export const QUEUE_PLACE_STEP_MS = 10_000

/** The place the queue draws: the start of the step the picture is in. */
export function queuePlaceStep(place: PlayingPlace): PlayingPlace {
  return {
    positionMs:
      Math.floor(Math.max(0, place.positionMs) / QUEUE_PLACE_STEP_MS) * QUEUE_PLACE_STEP_MS,
    durationMs: Math.round(Math.max(0, place.durationMs)),
  }
}

/** The row of what plays says where the player is now, not where the hub last heard it was. */
export function withPlayingPlace(row: MediaSummaryRow, place: PlayingPlace): MediaSummaryRow {
  if (place.durationMs <= 0) return row
  return {
    ...row,
    durationMs: row.durationMs ?? place.durationMs,
    progress: {
      itemId: row.id,
      updatedAt: row.progress?.updatedAt ?? 0,
      watched: row.progress?.watched ?? false,
      positionMs: Math.round(place.positionMs),
      durationMs: Math.round(place.durationMs),
    },
  }
}

/** How far down the list opens: on the row that plays, the one before it still in sight. */
export function queueOffset(index: number, rowHeight: number): number {
  return Math.max(0, index - 1) * rowHeight
}
