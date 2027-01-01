/**
 * use-player-subtitles — who draws the chosen subtitles. The app draws them over the picture when it
 * can read their text: a file beside the film or a downloaded one, or a rendition of the hub's
 * stream; the player's own track is then off, so a line never shows twice. The player's captions
 * come back when the picture leaves our window (picture in picture, AirPlay), and stay for a track
 * the app has no text of (one inside a film played as it is).
 */
import { useState } from 'react'
import type { MediaItemDetail } from './media-model.js'
import { isPictureSubtitle } from './media-start-tracks.js'
import { externalSelection } from './media-subtitles.js'
import { textSelection, type PlayerTrack, type TrackSelection } from './media-tracks.js'
import type { VttCue } from './media-vtt.js'
import { useSubtitleCues, type CueSource } from './use-subtitle-cues.js'
import type { SubtitleDrawing } from './components/MediaSubtitleShortStyle.js'

type FileStreams = NonNullable<MediaItemDetail['file']>['streams']

/**
 * Whether the track numbered `text` is made of pictures. The player numbers a film's own tracks in
 * file order; when it does not list them all, only a language whose every track is pictures counts.
 */
export function isPictureTrack(
  streams: FileStreams,
  listed: readonly PlayerTrack[],
  text: number,
): boolean {
  const inside = streams.filter((stream) => stream.kind === 'subtitle')
  if (inside.length === listed.length) {
    const at = listed.findIndex((track) => track.index === text)
    return isPictureSubtitle(inside[at]?.codec ?? '')
  }
  const language = listed.find((track) => track.index === text)?.language
  const alike = inside.filter((stream) => stream.language === language)
  return alike.length > 0 && alike.every((stream) => isPictureSubtitle(stream.codec))
}

export interface PlayerSubtitlesInput {
  /** The subtitle file shown, with where its WebVTT is read; `null` with none. */
  readonly file: {
    readonly id: string
    readonly url: string | null
    readonly headers?: Readonly<Record<string, string>> | undefined
  } | null
  /** The address of the hub's stream while it plays, else `null`. */
  readonly streamUrl: string | null
  /** The name the stream gives the chosen rendition. */
  readonly rendition: string | null
  /** The chosen track as the player numbers it. */
  readonly text: number | null
  readonly textTracks: readonly PlayerTrack[]
  readonly streams: FileStreams
  readonly positionMs: number
}

export interface PlayerSubtitles {
  /** What the app draws now; empty when the player does. */
  readonly cues: readonly VttCue[]
  readonly selectedTextTrack: TrackSelection
  readonly drawing: SubtitleDrawing
  readonly onPictureInPicture: (status: { readonly isActive: boolean }) => void
  readonly onExternalPlayback: (status: { readonly isExternalPlaybackActive: boolean }) => void
}

function sourceOf({ file, streamUrl, rendition, text }: PlayerSubtitlesInput): CueSource | null {
  if (file !== null)
    return file.url === null ? null : { kind: 'file', url: file.url, headers: file.headers }
  if (streamUrl === null || rendition === null || text === null) return null
  return { kind: 'rendition', url: streamUrl, name: rendition }
}

const NO_CUES: readonly VttCue[] = []

export function usePlayerSubtitles(input: PlayerSubtitlesInput): PlayerSubtitles {
  const [inPicture, setInPicture] = useState(false)
  const [elsewhere, setElsewhere] = useState(false)
  const source = sourceOf(input)
  const { cues, failed } = useSubtitleCues(source, input.positionMs)
  const ours = source !== null && !failed && !inPicture && !elsewhere
  const { file, text, textTracks, streams } = input
  const chosen = file !== null || text !== null
  // A rendition of the hub's stream is one of the file's TEXT streams: never pictures.
  const drawing: SubtitleDrawing =
    file === null &&
    text !== null &&
    input.streamUrl === null &&
    isPictureTrack(streams, textTracks, text)
      ? 'pictures'
      : chosen && (source === null || failed)
        ? 'device'
        : 'app'
  return {
    cues: ours ? cues : NO_CUES,
    selectedTextTrack: ours
      ? textSelection(null)
      : file === null
        ? textSelection(text)
        : externalSelection(file.id),
    drawing,
    onPictureInPicture: ({ isActive }) => setInPicture(isActive),
    onExternalPlayback: ({ isExternalPlaybackActive }) => setElsewhere(isExternalPlaybackActive),
  }
}
