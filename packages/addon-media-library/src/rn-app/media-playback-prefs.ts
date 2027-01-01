/**
 * media-playback-prefs — the playback preferences of the PERSON, which the hub keeps: play the
 * next episode, "Still watching?", what happens in an intro and the preferred languages. They
 * used to live on each device; a device's old values are handed to the hub once, and only where
 * the hub holds nothing yet. How the subtitles look is one of them.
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
import {
  DEFAULT_SUBTITLE_LOOK,
  isSameLook,
  parseSubtitleLook,
  type SubtitleLook,
} from './media-subtitle-look.js'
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
  readonly subtitleLook: SubtitleLook
}

export const DEFAULT_PLAYBACK_PREFS: PlaybackPrefsValues = {
  autoplayNext: true,
  stillWatching: false,
  stillWatchingAfter: DEFAULT_STILL_WATCHING_AFTER,
  introSkip: DEFAULT_INTRO_SKIP,
  audioLanguage: '',
  subtitleLanguage: '',
  subtitleLook: DEFAULT_SUBTITLE_LOOK,
}

/**
 * The hub's answer. `subtitleLook` ABSENT: a hub that does not know looks, so the look stays on
 * this device; `null`: the person never chose one.
 */
export type HubPlaybackPrefs = Omit<MediaPlaybackPrefs, 'subtitleLook'> & {
  readonly subtitleLook?: SubtitleLook | null
}

function isWire(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null)

/** What the hub answered; `null` when it is not an answer at all (a hub without the method answers nothing). */
export function parsePlaybackPrefs(raw: unknown): HubPlaybackPrefs | null {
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
    ...(raw.subtitleLook === undefined
      ? {}
      : { subtitleLook: parseSubtitleLook(raw.subtitleLook) }),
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
    subtitleLook: prefs.subtitleLook,
  }
}

/** The hub's values, with the default where the person never chose. */
export function hubPlaybackPrefs(
  hub: HubPlaybackPrefs,
  deviceLook: SubtitleLook = DEFAULT_SUBTITLE_LOOK,
): PlaybackPrefsValues {
  const after = STILL_WATCHING_OPTIONS.find((n) => n === hub.stillWatchingAfter)
  return {
    autoplayNext: hub.autoplayNext ?? DEFAULT_PLAYBACK_PREFS.autoplayNext,
    stillWatching: hub.stillWatching ?? DEFAULT_PLAYBACK_PREFS.stillWatching,
    stillWatchingAfter: after ?? DEFAULT_PLAYBACK_PREFS.stillWatchingAfter,
    introSkip: hub.introSkip ?? DEFAULT_PLAYBACK_PREFS.introSkip,
    audioLanguage: hub.audioLanguage ?? DEFAULT_PLAYBACK_PREFS.audioLanguage,
    subtitleLanguage: hub.subtitleLanguage ?? DEFAULT_PLAYBACK_PREFS.subtitleLanguage,
    subtitleLook:
      hub.subtitleLook === undefined
        ? deviceLook
        : (hub.subtitleLook ?? DEFAULT_PLAYBACK_PREFS.subtitleLook),
  }
}

/**
 * What a device hands to the hub the first time: only what the person CHANGED here. A value still
 * at its default says nothing, and sending it would make this device's default beat a choice made
 * on another device later. And only where the hub holds NOTHING: this device's copy of a value the
 * hub already keeps is the hub's own, not something to hand over.
 */
export function handoverValues(
  device: PlaybackPrefsValues,
  hub: HubPlaybackPrefs,
): MediaPlaybackPrefsPatch {
  const d = DEFAULT_PLAYBACK_PREFS
  return {
    ...(hub.autoplayNext === null && device.autoplayNext !== d.autoplayNext
      ? { autoplayNext: device.autoplayNext }
      : {}),
    ...(hub.stillWatching === null && device.stillWatching !== d.stillWatching
      ? { stillWatching: device.stillWatching }
      : {}),
    ...(hub.stillWatchingAfter === null && device.stillWatchingAfter !== d.stillWatchingAfter
      ? { stillWatchingAfter: device.stillWatchingAfter }
      : {}),
    ...(hub.introSkip === null && device.introSkip !== d.introSkip
      ? { introSkip: device.introSkip }
      : {}),
    ...(hub.audioLanguage === null && device.audioLanguage !== d.audioLanguage
      ? { audioLanguage: device.audioLanguage }
      : {}),
    ...(hub.subtitleLanguage === null && device.subtitleLanguage !== d.subtitleLanguage
      ? { subtitleLanguage: device.subtitleLanguage }
      : {}),
  }
}

/**
 * The look this device keeps (the Small / Large from before the looks, read into one), handed over
 * apart from the rest. Only to a hub that knows looks and holds none for the person.
 */
export function handoverLook(
  device: PlaybackPrefsValues,
  hub: HubPlaybackPrefs,
): MediaPlaybackPrefsPatch {
  return hub.subtitleLook === null && !isSameLook(device.subtitleLook, DEFAULT_SUBTITLE_LOOK)
    ? { subtitleLook: device.subtitleLook }
    : {}
}

/** `patch` without what this hub cannot keep. */
export function sendableValues(
  patch: MediaPlaybackPrefsPatch,
  hub: HubPlaybackPrefs,
): MediaPlaybackPrefsPatch {
  if (hub.subtitleLook !== undefined) return patch
  const { subtitleLook: _kept, ...rest } = patch
  return rest
}

/** The fields the hub HOLDS a usable value for: what this device copies, leaving its own value where the hub holds none. */
export function hubHeldValues(hub: HubPlaybackPrefs): MediaPlaybackPrefsPatch {
  const after = STILL_WATCHING_OPTIONS.find((n) => n === hub.stillWatchingAfter)
  return {
    ...(hub.autoplayNext !== null ? { autoplayNext: hub.autoplayNext } : {}),
    ...(hub.stillWatching !== null ? { stillWatching: hub.stillWatching } : {}),
    ...(after !== undefined ? { stillWatchingAfter: after } : {}),
    ...(hub.introSkip !== null ? { introSkip: hub.introSkip } : {}),
    ...(hub.audioLanguage !== null ? { audioLanguage: hub.audioLanguage } : {}),
    ...(hub.subtitleLanguage !== null ? { subtitleLanguage: hub.subtitleLanguage } : {}),
    ...(hub.subtitleLook ? { subtitleLook: hub.subtitleLook } : {}),
  }
}

/**
 * What the screen shows for the fields `patch` names, given what the hub holds: the hub's value,
 * or the default where it holds nothing. After a refused write the device's copy is set to these,
 * so it never keeps a value the person does not see.
 */
export function shownValues(
  patch: MediaPlaybackPrefsPatch,
  hub: HubPlaybackPrefs,
): MediaPlaybackPrefsPatch {
  const shown = hubPlaybackPrefs(hub)
  return {
    ...(patch.autoplayNext === undefined ? {} : { autoplayNext: shown.autoplayNext }),
    ...(patch.stillWatching === undefined ? {} : { stillWatching: shown.stillWatching }),
    ...(patch.stillWatchingAfter === undefined
      ? {}
      : { stillWatchingAfter: shown.stillWatchingAfter }),
    ...(patch.introSkip === undefined ? {} : { introSkip: shown.introSkip }),
    ...(patch.audioLanguage === undefined ? {} : { audioLanguage: shown.audioLanguage }),
    ...(patch.subtitleLanguage === undefined ? {} : { subtitleLanguage: shown.subtitleLanguage }),
    ...(patch.subtitleLook === undefined ? {} : { subtitleLook: shown.subtitleLook }),
  }
}

/** One field after a write of `patch` failed: back to `before` only if it still shows what that write put. */
function fieldAfterRefusal<K extends keyof HubPlaybackPrefs>(
  field: K,
  current: HubPlaybackPrefs,
  patch: MediaPlaybackPrefsPatch,
  before: HubPlaybackPrefs,
): HubPlaybackPrefs[K] {
  return patch[field] !== undefined && current[field] === patch[field]
    ? before[field]
    : current[field]
}

/**
 * What is shown after the hub refused `patch`: only the fields that write named go back to what
 * they were, and only where a later change has not replaced them. Everything else stays.
 */
export function afterRefusedWrite(
  current: HubPlaybackPrefs,
  patch: MediaPlaybackPrefsPatch,
  before: HubPlaybackPrefs,
): HubPlaybackPrefs {
  return {
    autoplayNext: fieldAfterRefusal('autoplayNext', current, patch, before),
    stillWatching: fieldAfterRefusal('stillWatching', current, patch, before),
    stillWatchingAfter: fieldAfterRefusal('stillWatchingAfter', current, patch, before),
    introSkip: fieldAfterRefusal('introSkip', current, patch, before),
    audioLanguage: fieldAfterRefusal('audioLanguage', current, patch, before),
    subtitleLanguage: fieldAfterRefusal('subtitleLanguage', current, patch, before),
    subtitleLook: fieldAfterRefusal('subtitleLook', current, patch, before),
  }
}

function fieldAnswered<K extends keyof HubPlaybackPrefs>(
  field: K,
  current: HubPlaybackPrefs,
  patch: MediaPlaybackPrefsPatch,
  answered: HubPlaybackPrefs,
): HubPlaybackPrefs[K] {
  return patch[field] !== undefined ? answered[field] : current[field]
}

/**
 * What is shown after the hub answered one write while another is still on its way: the answer for
 * the fields that write named, and what is shown now for the rest (the other write's value).
 */
export function afterAnsweredWrite(
  current: HubPlaybackPrefs,
  patch: MediaPlaybackPrefsPatch,
  answered: HubPlaybackPrefs,
): HubPlaybackPrefs {
  return {
    autoplayNext: fieldAnswered('autoplayNext', current, patch, answered),
    stillWatching: fieldAnswered('stillWatching', current, patch, answered),
    stillWatchingAfter: fieldAnswered('stillWatchingAfter', current, patch, answered),
    introSkip: fieldAnswered('introSkip', current, patch, answered),
    audioLanguage: fieldAnswered('audioLanguage', current, patch, answered),
    subtitleLanguage: fieldAnswered('subtitleLanguage', current, patch, answered),
    subtitleLook: fieldAnswered('subtitleLook', current, patch, answered),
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
  const mode =
    raw.subtitleMode === 'off' || raw.subtitleMode === 'language' ? raw.subtitleMode : null
  return {
    audioLanguage: text(raw.audioLanguage),
    subtitleMode: mode,
    subtitleLanguage: text(raw.subtitleLanguage),
  }
}
