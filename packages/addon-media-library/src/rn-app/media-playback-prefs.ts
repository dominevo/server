/**
 * media-playback-prefs — the playback preferences of the PERSON, which the hub keeps: play the
 * next episode, "Still watching?", what happens in an intro and the preferred languages. They
 * used to live on each device; a device's old values are handed to the hub once, and only where
 * the hub holds nothing yet. The subtitle size stays on the device.
 *
 * On the wire a field the person never chose is `null`, and the app's default applies; the empty
 * language is a real choice ("no preference").
 */
import type {
  MediaIntroSkipMode,
  MediaPlaybackPrefs,
  MediaPlaybackPrefsPatch,
  MediaSeriesLanguage,
} from '@dominevo/types'
import {
  DEFAULT_INTRO_SKIP,
  DEFAULT_STILL_WATCHING_AFTER,
  INTRO_SKIP_MODES,
  STILL_WATCHING_OPTIONS,
} from './media-next-episode.js'
import { introSkipFor, type MediaPrefs } from './media-prefs-store.js'

/** The values the player and the settings screen work with: every field decided. */
export interface PlaybackPrefsValues {
  readonly autoplayNext: boolean
  readonly stillWatching: boolean
  readonly stillWatchingAfter: number
  readonly introSkip: MediaIntroSkipMode
  /** Two letters; empty is "no preference". */
  readonly audioLanguage: string
  readonly subtitleLanguage: string
}

export const DEFAULT_PLAYBACK_PREFS: PlaybackPrefsValues = {
  autoplayNext: true,
  stillWatching: false,
  stillWatchingAfter: DEFAULT_STILL_WATCHING_AFTER,
  introSkip: DEFAULT_INTRO_SKIP,
  audioLanguage: '',
  subtitleLanguage: '',
}

function isWire(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** What the hub answered; `null` when it is not an answer at all (a hub without the method answers nothing). */
export function parsePlaybackPrefs(raw: unknown): MediaPlaybackPrefs | null {
  if (!isWire(raw)) return null
  return {
    autoplayNext: bool(raw.autoplayNext),
    stillWatching: bool(raw.stillWatching),
    stillWatchingAfter:
      typeof raw.stillWatchingAfter === 'number' && Number.isInteger(raw.stillWatchingAfter)
        ? raw.stillWatchingAfter
        : null,
    introSkip: INTRO_SKIP_MODES.find((mode) => mode === raw.introSkip) ?? null,
    audioLanguage: text(raw.audioLanguage),
    subtitleLanguage: text(raw.subtitleLanguage),
  }
}

/** What this device holds for that person (the old home of these preferences). */
export function devicePlaybackPrefs(prefs: MediaPrefs, userId: string | null): PlaybackPrefsValues {
  return {
    autoplayNext: prefs.autoplayNext,
    stillWatching: prefs.stillWatching,
    stillWatchingAfter: prefs.stillWatchingAfter,
    introSkip: introSkipFor(prefs, userId),
    audioLanguage: prefs.audioLanguage,
    subtitleLanguage: prefs.subtitleLanguage,
  }
}

/** The hub's values, with the default where the person never chose. */
export function hubPlaybackPrefs(hub: MediaPlaybackPrefs): PlaybackPrefsValues {
  const after = STILL_WATCHING_OPTIONS.find((n) => n === hub.stillWatchingAfter)
  return {
    autoplayNext: hub.autoplayNext ?? DEFAULT_PLAYBACK_PREFS.autoplayNext,
    stillWatching: hub.stillWatching ?? DEFAULT_PLAYBACK_PREFS.stillWatching,
    stillWatchingAfter: after ?? DEFAULT_PLAYBACK_PREFS.stillWatchingAfter,
    introSkip: hub.introSkip ?? DEFAULT_PLAYBACK_PREFS.introSkip,
    audioLanguage: hub.audioLanguage ?? DEFAULT_PLAYBACK_PREFS.audioLanguage,
    subtitleLanguage: hub.subtitleLanguage ?? DEFAULT_PLAYBACK_PREFS.subtitleLanguage,
  }
}

/**
 * What a device hands to the hub the first time: only what the person CHANGED here. A value still
 * at its default says nothing, and sending it would make this device's default beat a choice made
 * on another device later.
 */
export function handoverValues(device: PlaybackPrefsValues): MediaPlaybackPrefsPatch {
  const d = DEFAULT_PLAYBACK_PREFS
  return {
    ...(device.autoplayNext !== d.autoplayNext ? { autoplayNext: device.autoplayNext } : {}),
    ...(device.stillWatching !== d.stillWatching ? { stillWatching: device.stillWatching } : {}),
    ...(device.stillWatchingAfter !== d.stillWatchingAfter
      ? { stillWatchingAfter: device.stillWatchingAfter }
      : {}),
    ...(device.introSkip !== d.introSkip ? { introSkip: device.introSkip } : {}),
    ...(device.audioLanguage !== d.audioLanguage ? { audioLanguage: device.audioLanguage } : {}),
    ...(device.subtitleLanguage !== d.subtitleLanguage
      ? { subtitleLanguage: device.subtitleLanguage }
      : {}),
  }
}

export const NO_SERIES_LANGUAGE: MediaSeriesLanguage = {
  audioLanguage: null,
  subtitleMode: null,
  subtitleLanguage: null,
}

/** What the hub remembers for a series; `null` when it is not an answer (a hub without the method). */
export function parseSeriesLanguage(raw: unknown): MediaSeriesLanguage | null {
  if (!isWire(raw)) return null
  const mode = raw.subtitleMode === 'off' || raw.subtitleMode === 'language' ? raw.subtitleMode : null
  return {
    audioLanguage: text(raw.audioLanguage),
    subtitleMode: mode,
    subtitleLanguage: text(raw.subtitleLanguage),
  }
}
