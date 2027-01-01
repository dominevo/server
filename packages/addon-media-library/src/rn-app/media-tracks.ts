/**
 * media-tracks — the pure part of the player's "Audio & subtitles" sheet: a
 * readable label for an embedded track, which tracks the preferred languages
 * pick at load, and the playback speeds on offer.
 */
import { SelectedTrackType } from 'react-native-video'
import type { MediaSeriesLanguage } from '@dominevo/types'
import type { Translate } from './i18n/index.js'

/** One embedded track as the player reports it on load. */
export interface PlayerTrack {
  readonly index: number
  readonly title?: string | undefined
  readonly language?: string | undefined
  readonly selected?: boolean | undefined
  /** Said with the name every time (a forced or file rendition of a stream). */
  readonly marks?: readonly string[] | undefined
  /** Said only when two tracks would read the same, as the format is. */
  readonly forced?: boolean | undefined
  readonly hearingImpaired?: boolean | undefined
  readonly format?: string | undefined
}

/** The tracks the player starts on: `null` audio is the system default, `null` text is off. */
export interface TrackChoice {
  readonly audio: number | null
  readonly text: number | null
}

/** The speeds the sheet offers, slowest first. */
export const SPEED_OPTIONS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
export const DEFAULT_SPEED = 1

/** Languages a preference can name; the empty value is "no preference". */
export const PREFERRED_LANGUAGES: readonly string[] = [
  'it',
  'en',
  'fr',
  'de',
  'es',
  'pt',
  'nl',
  'ru',
  'ja',
  'zh',
  'ko',
  'ar',
]

// ISO 639-2 codes (terminologic and bibliographic) the files carry, to the two-letter code a preference uses.
const THREE_TO_TWO: Readonly<Record<string, string>> = {
  ita: 'it',
  eng: 'en',
  fra: 'fr',
  fre: 'fr',
  deu: 'de',
  ger: 'de',
  spa: 'es',
  por: 'pt',
  nld: 'nl',
  dut: 'nl',
  rus: 'ru',
  jpn: 'ja',
  zho: 'zh',
  chi: 'zh',
  kor: 'ko',
  ara: 'ar',
  pol: 'pl',
  tur: 'tr',
  swe: 'sv',
  ell: 'el',
  gre: 'el',
}

/** "ita", "it-IT" and "IT" are all "it"; an unknown code is lower-cased as it came. */
export function normalizeLanguage(code: string | null | undefined): string | null {
  if (code === null || code === undefined) return null
  const base = code.trim().toLowerCase().split(/[-_]/)[0] ?? ''
  if (base.length === 0 || base === 'und' || base === 'unk') return null
  return THREE_TO_TWO[base] ?? base
}

/** The language written in the app's language; the code itself when the runtime cannot name it. */
export function languageName(code: string | null | undefined, locale: string): string | null {
  const norm = normalizeLanguage(code)
  if (norm === null) return null
  try {
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(norm)
    if (name !== undefined && name.toLowerCase() !== norm)
      return name.charAt(0).toUpperCase() + name.slice(1)
  } catch {
    // the runtime has no display names: the code stands in
  }
  return norm.toUpperCase()
}

/** "Italiano", "Italiano · Commentary", or "Track 2" when the file says nothing. */
export function trackLabel(
  track: PlayerTrack,
  locale: string,
  fallback: (n: number) => string,
): string {
  const language = languageName(track.language, locale)
  const title = track.title?.trim() ?? ''
  if (language === null) return title.length > 0 ? title : fallback(track.index + 1)
  if (title.length === 0 || title.toLowerCase() === language.toLowerCase()) return language
  return `${language} · ${title}`
}

/** The words a list of tracks is named with. */
export interface TrackWords {
  readonly numbered: (n: number) => string
  readonly forced: string
  readonly hearingImpaired: string
  readonly chineseSimplified: string
  readonly chineseTraditional: string
}

export function trackWords(t: Translate): TrackWords {
  return {
    numbered: (n) => t('media.player.trackNumber', { number: n }),
    forced: t('media.player.subtitleForced'),
    hearingImpaired: t('media.player.subtitleHearingImpaired'),
    chineseSimplified: t('media.player.chineseSimplified'),
    chineseTraditional: t('media.player.chineseTraditional'),
  }
}

// The marks release names put on a Chinese track for the script it is written in.
const CHINESE_VARIANTS = [
  { word: 'chineseSimplified', mark: /(?<![a-z])(?:chs|zh[-_ ]?hans|sc)(?![a-z])/i },
  { word: 'chineseTraditional', mark: /(?<![a-z])(?:cht|zh[-_ ]?hant|tc)(?![a-z])/i },
] as const

/** What is left of a title once its variant mark is taken out: the source that made the track. */
function sourceName(title: string, mark: RegExp): string {
  return title
    .replace(mark, ' ')
    .replace(/[[\](){}]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s·|,;:&+/._-]+|[\s·|,;:&+/._-]+$/g, '')
}

interface NamedTrack {
  readonly track: PlayerTrack
  readonly name: string
  /** Added only when another track reads the same. */
  readonly source: string
}

function namedTrack(track: PlayerTrack, locale: string, words: TrackWords): NamedTrack {
  const title = track.title?.trim() ?? ''
  const variant =
    normalizeLanguage(track.language) === 'zh'
      ? CHINESE_VARIANTS.find(({ mark }) => mark.test(title))
      : undefined
  const name =
    variant === undefined ? trackLabel(track, locale, words.numbered) : words[variant.word]
  return { track, name, source: variant === undefined ? '' : sourceName(title, variant.mark) }
}

/** The places of the names that more than one entry has. */
function repeated(names: readonly string[]): ReadonlySet<string> {
  return new Set(names.filter((name, at) => names.indexOf(name) !== at))
}

/** Appends `more` to every name that another shares, only where it tells some of them apart. */
function tellApart(names: readonly string[], more: readonly string[]): readonly string[] {
  const shared = repeated(names)
  return names.map((name, at) => {
    const own = more[at] ?? ''
    if (!shared.has(name) || own === '') return name
    const differs = more.some((other, i) => names[i] === name && other !== own)
    return differs ? `${name} · ${own}` : name
  })
}

/**
 * The names of a list of tracks, in its order: a language and a title (or the Chinese script it
 * marks), with its marks. Two that would read the same are told apart by their source, then the
 * forced and hearing-impaired flags, then the format, then a number.
 */
export function trackLabels(
  tracks: readonly PlayerTrack[],
  locale: string,
  words: TrackWords,
): readonly string[] {
  const named = tracks.map((track) => namedTrack(track, locale, words))
  const marked = named.map(({ track, name }) => [name, ...(track.marks ?? [])].join(' · '))
  const sourced = tellApart(
    marked,
    named.map(({ source }) => source),
  )
  const flagged = tellApart(
    sourced,
    tracks.map((track) =>
      [
        track.forced === true ? words.forced : null,
        track.hearingImpaired === true ? words.hearingImpaired : null,
      ]
        .filter((flag) => flag !== null && !(track.marks ?? []).includes(flag))
        .join(' · '),
    ),
  )
  const formatted = tellApart(
    flagged,
    tracks.map((track) => track.format ?? ''),
  )
  return formatted.map((name, at) => {
    const before = formatted.slice(0, at).filter((other) => other === name).length
    return before === 0 ? name : `${name} ${String(before + 1)}`
  })
}

function findByLanguage(tracks: readonly PlayerTrack[], language: string): PlayerTrack | undefined {
  const wanted = normalizeLanguage(language)
  if (wanted === null) return undefined
  return tracks.find((track) => normalizeLanguage(track.language) === wanted)
}

export interface TrackChoiceInput {
  readonly audioTracks: readonly PlayerTrack[]
  readonly textTracks: readonly PlayerTrack[]
  /** Two-letter code, or the empty string for no preference. */
  readonly preferredAudio: string
  readonly preferredSubtitle: string
}

/**
 * The preferred audio language if the file has it (subtitles off); else the
 * preferred subtitle language if the file has it (audio stays the default);
 * else subtitles off.
 */
export function chooseTracks({
  audioTracks,
  textTracks,
  preferredAudio,
  preferredSubtitle,
}: TrackChoiceInput): TrackChoice {
  const audio = preferredAudio.length > 0 ? findByLanguage(audioTracks, preferredAudio) : undefined
  if (audio !== undefined) return { audio: audio.index, text: null }
  const text =
    preferredSubtitle.length > 0 ? findByLanguage(textTracks, preferredSubtitle) : undefined
  return { audio: null, text: text?.index ?? null }
}

export interface SeriesTrackChoiceInput extends TrackChoiceInput {
  /** What the person chose inside this series, or nothing. */
  readonly series: MediaSeriesLanguage
}

function indexOfLanguage(tracks: readonly PlayerTrack[], language: string | null): number | null {
  if (language === null || language.length === 0) return null
  return findByLanguage(tracks, language)?.index ?? null
}

/**
 * The tracks an episode opens with: what the person chose inside the series wins over the
 * preferred languages, each half on its own (an audio choice does not switch subtitles off, and
 * "subtitles off" is remembered as such). A language this file lacks falls back to the preferred one.
 */
export function chooseSeriesTracks({ series, ...input }: SeriesTrackChoiceInput): TrackChoice {
  const base = chooseTracks(input)
  const seriesAudio = indexOfLanguage(input.audioTracks, series.audioLanguage)
  const audio = seriesAudio ?? base.audio
  if (series.subtitleMode === 'off') return { audio, text: null }
  if (series.subtitleMode === 'language') {
    const seriesText = indexOfLanguage(input.textTracks, series.subtitleLanguage)
    return { audio, text: seriesText ?? base.text }
  }
  return { audio, text: base.text }
}

/** What a pick in the player's sheet asks the hub to remember; `null` when the track says no language. */
export function audioPickToRemember(
  tracks: readonly PlayerTrack[],
  index: number,
): { readonly audioLanguage: string } | null {
  const language = tracks.find((track) => track.index === index)?.language?.trim() ?? ''
  return language.length > 0 ? { audioLanguage: language } : null
}

export type SubtitlePickToRemember =
  | { readonly subtitleMode: 'off' }
  | { readonly subtitleMode: 'language'; readonly subtitleLanguage: string }

export function subtitlePickToRemember(
  tracks: readonly PlayerTrack[],
  index: number | null,
): SubtitlePickToRemember | null {
  if (index === null) return { subtitleMode: 'off' }
  const language = tracks.find((track) => track.index === index)?.language?.trim() ?? ''
  return language.length > 0 ? { subtitleMode: 'language', subtitleLanguage: language } : null
}

/** An external subtitle file picked in the sheet: remembered by its language, like a track of the file; `null` when it names none. */
export function externalSubtitlePickToRemember(
  language: string | null | undefined,
): SubtitlePickToRemember | null {
  const named = language?.trim() ?? ''
  return named.length > 0 ? { subtitleMode: 'language', subtitleLanguage: named } : null
}

/** "0.5×", "1×", "1.25×". */
export function speedLabel(speed: number): string {
  return `${speed}×`
}

export interface PreferenceInput extends TrackChoiceInput {
  /** What the person chose inside this series; left out for a title that is not an episode. */
  readonly series?: MediaSeriesLanguage
  /** The person picked a track in the sheet: nothing below overrides it. */
  readonly picked: boolean
  /** What plays now. */
  readonly current: TrackChoice
  /** Only once the stored preferences are read; before that the choice waits. */
  readonly hydrated: boolean
}

/** The choice to show: the current one when a pick was made or the preferences are not read yet, else the preferred one. */
export function applyPreferences({
  picked,
  current,
  hydrated,
  series,
  ...input
}: PreferenceInput): TrackChoice {
  if (picked || !hydrated) return current
  const choice =
    series === undefined ? chooseTracks(input) : chooseSeriesTracks({ ...input, series })
  const fallbackAudio = input.audioTracks.find((track) => track.selected === true)?.index ?? null
  return { audio: choice.audio ?? fallbackAudio, text: choice.text }
}

export interface TrackSelection {
  readonly type: SelectedTrackType
  readonly value?: number | string
}

/** The player's `selectedTextTrack`: disabled when off, the picked index otherwise. */
export function textSelection(text: number | null): TrackSelection {
  return text === null
    ? { type: SelectedTrackType.DISABLED }
    : { type: SelectedTrackType.INDEX, value: text }
}

/** The player's `selectedAudioTrack`: the system default until one is chosen. */
export function audioSelection(audio: number | null): TrackSelection | undefined {
  return audio === null ? undefined : { type: SelectedTrackType.INDEX, value: audio }
}

/**
 * Picture in picture is offered on iOS only: Android needs the native build that
 * carries the plugin flag `enableAndroidPictureInPicture`. It also never starts
 * on leaving while paused or ended.
 */
export function pipAvailable(platform: string): boolean {
  return platform === 'ios'
}

export function pipOnLeave(platform: string, paused: boolean, ended: boolean): boolean {
  return pipAvailable(platform) && !paused && !ended
}

/** Subtitle sizes in sp, smallest first. */
const SUBTITLE_FONT: Readonly<Record<'small' | 'medium' | 'large', number>> = {
  small: 14,
  medium: 18,
  large: 24,
}

/**
 * The size of the subtitles is styled by react-native-video on Android only
 * (`subtitleStyle`); iOS and the web draw them with the system's own captions.
 */
export function subtitleStyleAvailable(platform: string): boolean {
  return platform === 'android'
}

/** The player's `subtitleStyle` for a size; `undefined` where it is not applied. */
export function subtitleStyleFor(
  platform: string,
  size: 'small' | 'medium' | 'large',
): { readonly fontSize: number } | undefined {
  return subtitleStyleAvailable(platform) ? { fontSize: SUBTITLE_FONT[size] } : undefined
}
