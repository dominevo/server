/**
 * media-subtitles — the pure part of the external subtitle tracks (sidecar files the hub serves as
 * WebVTT): the delay and the URL that carries it, the text track the player is given, and its selection.
 * Embedded tracks cannot be shifted: only a track the plugin loads itself takes `offsetMs`.
 */
import type { MediaItemDetail } from './media-model.js'
import { SelectedTrackType } from 'react-native-video'
import {
  normalizeLanguage,
  trackLabels,
  type TrackSelection,
  type TrackWords,
} from './media-tracks.js'

/** One external subtitle file of an item. */
export type ExternalSubtitle = MediaItemDetail['externalSubtitles'][number]

/** One press of the delay buttons. */
export const SUBTITLE_DELAY_STEP_MS = 100
/** The most the hub shifts a track either way. */
export const SUBTITLE_DELAY_MAX_MS = 600_000

/** A track the player was given by the plugin carries this in its title; embedded tracks never do. */
// How the hub names a file it fetched online: `os` and the service's number.
const ONLINE_FILE = /^os\d+$/
const ONLINE_SERVICE = 'OpenSubtitles'
const EXTERNAL_TITLE_PREFIX = 'dominevo-ext:'

export function clampSubtitleDelay(ms: number): number {
  return Math.min(SUBTITLE_DELAY_MAX_MS, Math.max(-SUBTITLE_DELAY_MAX_MS, Math.round(ms)))
}

/** One step later (`1`) or earlier (`-1`), kept on the 0.1 s grid. */
export function stepSubtitleDelay(delayMs: number, direction: 1 | -1): number {
  const next = delayMs + direction * SUBTITLE_DELAY_STEP_MS
  return clampSubtitleDelay(Math.round(next / SUBTITLE_DELAY_STEP_MS) * SUBTITLE_DELAY_STEP_MS)
}

/** "+0.3 s", "-1.2 s", "0.0 s". */
export function formatSubtitleDelay(delayMs: number): string {
  const seconds = (delayMs / 1000).toFixed(1)
  return delayMs > 0 ? `+${seconds} s` : `${seconds} s`
}

/** The hub path of the track with the delay applied; no query at all for a zero delay. */
export function externalSubtitlePath(path: string, delayMs: number): string {
  const delay = clampSubtitleDelay(delayMs)
  if (delay === 0) return path
  return `${path}${path.includes('?') ? '&' : '?'}offsetMs=${delay}`
}

export function externalTrackTitle(id: string): string {
  return `${EXTERNAL_TITLE_PREFIX}${id}`
}

/** True for a track the plugin itself added to the source. */
export function isExternalTrackTitle(title: string | undefined): boolean {
  return title !== undefined && title.startsWith(EXTERNAL_TITLE_PREFIX)
}

export interface ExternalTextTrack {
  readonly title: string
  readonly language: string
  readonly type: 'text/vtt'
  readonly uri: string
}

/** The text track handed to the player for the chosen external subtitle. */
export function externalTextTrack(subtitle: ExternalSubtitle, uri: string): ExternalTextTrack {
  return {
    title: externalTrackTitle(subtitle.id),
    language: normalizeLanguage(subtitle.language) ?? 'und',
    type: 'text/vtt',
    uri,
  }
}

/** `selectedTextTrack` for the external subtitle `id`. */
export function externalSelection(id: string): TrackSelection {
  return { type: SelectedTrackType.TITLE, value: externalTrackTitle(id) }
}

/**
 * What a file's label says besides its language and "forced", which are said on their own. A file
 * fetched online carries the service's number in its name: the service is named, not the number.
 */
function ownLabel(subtitle: ExternalSubtitle): string {
  const language = subtitle.language?.toLowerCase()
  return subtitle.label
    .split(' ')
    .filter((word, at) => !(at === 0 && word.toLowerCase() === language))
    .filter((word) => !(subtitle.forced && word === 'forced'))
    .map((word) => (ONLINE_FILE.test(word) ? ONLINE_SERVICE : word))
    .join(' ')
}

/** The names of the subtitle files of a list: language and the file's own label, told apart. */
export function externalNames(
  subtitles: readonly ExternalSubtitle[],
  locale: string,
  words: TrackWords,
): readonly string[] {
  return trackLabels(
    subtitles.map((subtitle, index) => ({
      index,
      title: ownLabel(subtitle),
      language: subtitle.language ?? undefined,
      marks: subtitle.forced ? [words.forced] : [],
      format: subtitle.format.toUpperCase(),
    })),
    locale,
    words,
  )
}

/** The video source the player is given. */
export interface PlayerSource {
  readonly uri: string
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly textTracks?: readonly ExternalTextTrack[]
  /** Where the picture starts, in ms; absent for the top. */
  readonly startPosition?: number
}

function sameHeaders(
  a: Readonly<Record<string, string>> | undefined,
  b: Readonly<Record<string, string>> | undefined,
): boolean {
  const left = Object.entries(a ?? {})
  const right = b ?? {}
  return left.length === Object.keys(right).length && left.every(([k, v]) => right[k] === v)
}

/**
 * The file plus the chosen external track. The player loads a side-loaded track with the credential of
 * the VIDEO source (iOS reuses its asset options, Android its data source factory; a text track's own
 * `headers` are ignored by both), so the track travels only when the hub asks the same credential for
 * it as for the file; otherwise it is left out rather than fetched without one.
 */
export function withExternalTrack(
  base: PlayerSource,
  track: ExternalTextTrack | null,
  trackHeaders: Readonly<Record<string, string>> | undefined,
): PlayerSource {
  if (track === null || !sameHeaders(base.headers, trackHeaders)) return base
  return { ...base, textTracks: [track] }
}
