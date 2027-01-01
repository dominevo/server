/**
 * media-start-tracks — the audio and subtitles picked on a title's page before it starts. The pick
 * is kept in memory, by item, and the player opens with it. The page counts the tracks the scan
 * stored and the player the ones it can play, so a pick is a language and which track of that
 * language it is, never a bare number: a track the player does not have falls back to the
 * preferences.
 */
import { create } from 'zustand'
import type { MediaItemDetail } from '@dominevo/types'
import { normalizeLanguage, type PlayerTrack, type TrackChoice } from './media-tracks.js'

type StoredStream = NonNullable<MediaItemDetail['file']>['streams'][number]

/** The `nth` (0 first) track of a language; `null` is "says no language". */
export interface TrackRef {
  readonly language: string | null
  readonly nth: number
}

export type SubtitleStart =
  | { readonly kind: 'off' }
  | { readonly kind: 'track'; readonly track: TrackRef }
  | { readonly kind: 'file'; readonly id: string }

/** What was picked; a half nobody touched is absent and follows the preferences. */
export interface StartPick {
  readonly audio?: TrackRef
  readonly subtitles?: SubtitleStart
}

/** Subtitles drawn as pictures: not every player shows them, so none is offered before it opens. */
const PICTURE_SUBTITLES: ReadonlySet<string> = new Set([
  'hdmv_pgs_subtitle',
  'pgssub',
  'dvd_subtitle',
  'dvdsub',
  'dvb_subtitle',
  'dvbsub',
  'xsub',
])

// What a person calls the format, where the codec's own name says something else.
const FORMAT_NAMES: Readonly<Record<string, string>> = {
  subrip: 'SRT',
  mov_text: 'SRT',
  ssa: 'ASS',
  webvtt: 'VTT',
  hdmv_pgs_subtitle: 'PGS',
}

/** Whether a codec's subtitles are pictures, not text. */
export function isPictureSubtitle(codec: string): boolean {
  return PICTURE_SUBTITLES.has(codec.toLowerCase())
}

/** One stream of the file as a track of a list, numbered `index`. */
export function storedTrack(stream: StoredStream, index: number): PlayerTrack {
  return {
    index,
    language: stream.language ?? undefined,
    selected: stream.isDefault,
    title: stream.title ?? undefined,
    forced: stream.isForced,
    hearingImpaired: stream.isHearingImpaired,
    format: FORMAT_NAMES[stream.codec.toLowerCase()] ?? stream.codec.toUpperCase(),
  }
}

/** The tracks of a stored file as the player would list them; `[]` while the file is not read. */
export function storedTracks(
  file: MediaItemDetail['file'],
  kind: 'audio' | 'subtitle',
): readonly PlayerTrack[] {
  if (file === null || !file.probed) return []
  return file.streams
    .filter((stream) => stream.kind === kind)
    .filter((stream) => kind === 'audio' || !isPictureSubtitle(stream.codec))
    .map(storedTrack)
}

export function trackRef(tracks: readonly PlayerTrack[], index: number): TrackRef | null {
  const at = tracks.findIndex((track) => track.index === index)
  const track = tracks[at]
  if (track === undefined) return null
  const language = normalizeLanguage(track.language)
  const nth = tracks
    .slice(0, at)
    .filter((other) => normalizeLanguage(other.language) === language).length
  return { language, nth }
}

/** The picked track in another list of the same file; `null` when that list has none of the language. */
export function findTrack(tracks: readonly PlayerTrack[], ref: TrackRef): number | null {
  const same = tracks.filter((track) => normalizeLanguage(track.language) === ref.language)
  return (same[ref.nth] ?? same[0])?.index ?? null
}

export interface StartChoice extends TrackChoice {
  readonly externalId: string | null
}

/** The preferred tracks with the pick laid over them, each half on its own. */
export function withStartPick(
  base: TrackChoice,
  pick: StartPick | undefined,
  audioTracks: readonly PlayerTrack[],
  textTracks: readonly PlayerTrack[],
): StartChoice {
  const audio =
    pick?.audio === undefined ? base.audio : (findTrack(audioTracks, pick.audio) ?? base.audio)
  const subtitles = pick?.subtitles
  if (subtitles === undefined) return { audio, text: base.text, externalId: null }
  if (subtitles.kind === 'off') return { audio, text: null, externalId: null }
  if (subtitles.kind === 'file') return { audio, text: null, externalId: subtitles.id }
  return { audio, text: findTrack(textTracks, subtitles.track) ?? base.text, externalId: null }
}

interface StartTracksState {
  readonly picks: ReadonlyMap<string, StartPick>
  readonly pick: (itemId: string, change: StartPick) => void
}

export const useStartTracksStore = create<StartTracksState>()((set) => ({
  picks: new Map(),
  pick: (itemId, change) =>
    set(({ picks }) => ({
      picks: new Map(picks).set(itemId, { ...picks.get(itemId), ...change }),
    })),
}))

/** What was picked for this item on its page, or `undefined`. */
export function startPickOf(itemId: string): StartPick | undefined {
  return useStartTracksStore.getState().picks.get(itemId)
}

/** A pick made in the player of a title that was picked for: the page then says what plays. */
export function updateStartPick(itemId: string, change: StartPick): void {
  const { picks, pick } = useStartTracksStore.getState()
  if (picks.has(itemId)) pick(itemId, change)
}

export function forgetStartPicks(): void {
  useStartTracksStore.setState({ picks: new Map() })
}
