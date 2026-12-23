/**
 * media-player-tracks — the player library's track lists as the app's own `PlayerTrack`s.
 */
import { isExternalTrackTitle } from './media-subtitles.js'
import type { PlayerTrack } from './media-tracks.js'

/** A track as the player library reports it. */
export interface ReportedTrack {
  readonly index: number
  readonly title?: string
  readonly language?: string
  readonly selected?: boolean
}

export function toPlayerTrack(track: ReportedTrack): PlayerTrack {
  return {
    index: track.index,
    title: track.title,
    language: track.language,
    selected: track.selected,
  }
}

/** The file's own text tracks: the one the app added for an external subtitle is not among them. */
export function embeddedTracks(tracks: readonly ReportedTrack[]): readonly PlayerTrack[] {
  return tracks.filter((track) => !isExternalTrackTitle(track.title)).map(toPlayerTrack)
}
