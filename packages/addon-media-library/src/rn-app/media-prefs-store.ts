/**
 * media-prefs-store — the media surface's own preferences, kept on this device. All are the
 * device's, except what happens in an intro, which is kept per signed-in person. The playback ones
 * are the person's and the hub keeps them (`use-playback-prefs`): here they are this device's copy,
 * what plays while the hub has not answered or cannot be reached.
 *
 * Only a preference the player really reads lives here: "play the next episode
 * automatically", "still watching?", how the subtitles look, what happens in an intro and the
 * preferred audio / subtitle language. The playback speed is per session and is never stored. In memory first, so a screen opens on the value with no
 * storage round trip; storage carries it across a restart. Unreadable storage
 * is "the default", never a throw.
 */
import { create } from 'zustand'
import {
  DEFAULT_INTRO_SKIP,
  DEFAULT_STILL_WATCHING_AFTER,
  INTRO_SKIP_MODES,
  STILL_WATCHING_OPTIONS,
  type IntroSkipMode,
} from './media-next-episode.js'
import {
  DEFAULT_SUBTITLE_LOOK,
  isSameLook,
  legacySubtitleLook,
  parseSubtitleLook,
  type SubtitleLook,
} from './media-subtitle-look.js'

interface PrefsStorage {
  readonly getItem: (key: string) => Promise<string | null>
  readonly setItem: (key: string, value: string) => Promise<void>
}

let storageLoad: Promise<PrefsStorage | null> | null = null

/**
 * The host's async-storage, loaded on first use. A host without the native module degrades to the
 * in-memory defaults instead of refusing the whole plugin at import time.
 */
function loadStorage(): Promise<PrefsStorage | null> {
  storageLoad ??= import('@react-native-async-storage/async-storage').then(
    (m): PrefsStorage | null => m.default,
    (): null => null,
  )
  return storageLoad
}

export const MEDIA_PREFS_STORAGE_KEY = 'viewer-media-prefs-v1'

export interface MediaPrefs {
  /** At the end of an episode, start the next one after the countdown. */
  readonly autoplayNext: boolean
  /** Preferred audio language, two letters; empty is "no preference". */
  readonly audioLanguage: string
  /** Preferred subtitle language, two letters; empty is "no preference". */
  readonly subtitleLanguage: string
  /** Ask "Still watching?" instead of autoplaying after `stillWatchingAfter` episodes in a row. */
  readonly stillWatching: boolean
  readonly stillWatchingAfter: number
  readonly subtitleLook: SubtitleLook
  /**
   * Inside an intro marker: nothing, a "Skip intro" button, or the jump by itself. A choice of the
   * PERSON, not of the device: the hub keeps no per-person preferences for this app, so this
   * device's store holds one entry per signed-in user id.
   */
  readonly introSkipByUser: IntroSkipByUser
}

export type IntroSkipByUser = Readonly<Record<string, IntroSkipMode>>

/** What that person chose on this device; the default for one who never did, or who is not known yet. */
export function introSkipFor(
  prefs: Pick<MediaPrefs, 'introSkipByUser'>,
  userId: string | null,
): IntroSkipMode {
  if (userId === null) return DEFAULT_INTRO_SKIP
  return prefs.introSkipByUser[userId] ?? DEFAULT_INTRO_SKIP
}

function parseIntroSkipByUser(raw: unknown): IntroSkipByUser {
  if (!isRecord(raw)) return {}
  const out: Record<string, IntroSkipMode> = {}
  for (const [userId, value] of Object.entries(raw)) {
    const mode = INTRO_SKIP_MODES.find((m) => m === value)
    if (mode !== undefined) out[userId] = mode
  }
  return out
}

export const DEFAULT_MEDIA_PREFS: MediaPrefs = {
  autoplayNext: true,
  audioLanguage: '',
  subtitleLanguage: '',
  stillWatching: false,
  stillWatchingAfter: DEFAULT_STILL_WATCHING_AFTER,
  subtitleLook: DEFAULT_SUBTITLE_LOOK,
  introSkipByUser: {},
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function parseMediaPrefs(raw: string | null | undefined): MediaPrefs {
  if (raw === null || raw === undefined) return DEFAULT_MEDIA_PREFS
  try {
    const v: unknown = JSON.parse(raw)
    if (isRecord(v)) {
      const o = v
      return {
        autoplayNext: o.autoplayNext !== false,
        audioLanguage: typeof o.audioLanguage === 'string' ? o.audioLanguage : '',
        subtitleLanguage: typeof o.subtitleLanguage === 'string' ? o.subtitleLanguage : '',
        stillWatching: o.stillWatching === true,
        stillWatchingAfter:
          STILL_WATCHING_OPTIONS.find((n) => n === o.stillWatchingAfter) ??
          DEFAULT_STILL_WATCHING_AFTER,
        // `subtitleSize` is what a device kept before the looks: read into one, and stored no more
        subtitleLook:
          parseSubtitleLook(o.subtitleLook) ??
          legacySubtitleLook(o.subtitleSize) ??
          DEFAULT_SUBTITLE_LOOK,
        introSkipByUser: parseIntroSkipByUser(o.introSkipByUser),
      }
    }
  } catch {
    // fall through to the default
  }
  return DEFAULT_MEDIA_PREFS
}

interface MediaPrefsState extends MediaPrefs {
  readonly hydrated: boolean
  hydrate: () => Promise<void>
  setAutoplayNext: (value: boolean) => void
  setAudioLanguage: (value: string) => void
  setSubtitleLanguage: (value: string) => void
  setStillWatching: (value: boolean) => void
  setStillWatchingAfter: (value: number) => void
  setIntroSkip: (userId: string, value: IntroSkipMode) => void
  /**
   * Several playback values at once, stored in one write: a change made while the hub keeps none,
   * or the hub's own values copied here so the player has the latest when the hub is unreachable.
   * What happens in an intro is per person: without a user id it is left as it is.
   */
  setPlayback: (values: PlaybackValuesPatch, userId: string | null) => void
}

/** The playback values of this store a caller may name; a field left out is not touched. */
export interface PlaybackValuesPatch {
  readonly autoplayNext?: boolean | undefined
  readonly stillWatching?: boolean | undefined
  readonly stillWatchingAfter?: number | undefined
  readonly introSkip?: IntroSkipMode | undefined
  readonly audioLanguage?: string | undefined
  readonly subtitleLanguage?: string | undefined
  readonly subtitleLook?: SubtitleLook | undefined
}

/** `prefs` with `values` applied; the same object when nothing would change (no write then). */
export function withPlaybackValues(
  prefs: MediaPrefs,
  values: PlaybackValuesPatch,
  userId: string | null,
): MediaPrefs {
  const introSkip = userId === null ? undefined : values.introSkip
  const next: MediaPrefs = {
    ...prefs,
    autoplayNext: values.autoplayNext ?? prefs.autoplayNext,
    stillWatching: values.stillWatching ?? prefs.stillWatching,
    stillWatchingAfter: values.stillWatchingAfter ?? prefs.stillWatchingAfter,
    audioLanguage: values.audioLanguage ?? prefs.audioLanguage,
    subtitleLanguage: values.subtitleLanguage ?? prefs.subtitleLanguage,
    subtitleLook:
      values.subtitleLook === undefined || isSameLook(values.subtitleLook, prefs.subtitleLook)
        ? prefs.subtitleLook
        : values.subtitleLook,
    introSkipByUser:
      userId === null || introSkip === undefined || prefs.introSkipByUser[userId] === introSkip
        ? prefs.introSkipByUser
        : { ...prefs.introSkipByUser, [userId]: introSkip },
  }
  const same =
    next.autoplayNext === prefs.autoplayNext &&
    next.stillWatching === prefs.stillWatching &&
    next.stillWatchingAfter === prefs.stillWatchingAfter &&
    next.audioLanguage === prefs.audioLanguage &&
    next.subtitleLanguage === prefs.subtitleLanguage &&
    next.subtitleLook === prefs.subtitleLook &&
    next.introSkipByUser === prefs.introSkipByUser
  return same ? prefs : next
}

/** The read of the stored values in flight, shared by everybody who asks meanwhile. */
let hydrating: Promise<void> | null = null

type PlaybackFields = Pick<
  MediaPrefs,
  | 'autoplayNext'
  | 'stillWatching'
  | 'stillWatchingAfter'
  | 'audioLanguage'
  | 'subtitleLanguage'
  | 'subtitleLook'
  | 'introSkipByUser'
>

function playbackFields(prefs: MediaPrefs): PlaybackFields {
  return {
    autoplayNext: prefs.autoplayNext,
    stillWatching: prefs.stillWatching,
    stillWatchingAfter: prefs.stillWatchingAfter,
    audioLanguage: prefs.audioLanguage,
    subtitleLanguage: prefs.subtitleLanguage,
    subtitleLook: prefs.subtitleLook,
    introSkipByUser: prefs.introSkipByUser,
  }
}

function persist(prefs: MediaPrefs): void {
  const {
    autoplayNext,
    audioLanguage,
    subtitleLanguage,
    stillWatching,
    stillWatchingAfter,
    subtitleLook,
    introSkipByUser,
  } = prefs
  const value = JSON.stringify({
    autoplayNext,
    audioLanguage,
    subtitleLanguage,
    stillWatching,
    stillWatchingAfter,
    subtitleLook,
    introSkipByUser,
  })
  void loadStorage()
    .then((storage) => storage?.setItem(MEDIA_PREFS_STORAGE_KEY, value))
    .catch(() => undefined)
}

export const useMediaPrefsStore = create<MediaPrefsState>((set, get) => ({
  ...DEFAULT_MEDIA_PREFS,
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return Promise.resolve()
    // one read however many ask: a second one landing late would undo what was set in between
    hydrating ??= (async () => {
      const storage = await loadStorage()
      const raw =
        storage === null ? null : await storage.getItem(MEDIA_PREFS_STORAGE_KEY).catch(() => null)
      set({ ...parseMediaPrefs(raw), hydrated: true })
    })().finally(() => {
      hydrating = null
    })
    return hydrating
  },
  setAutoplayNext: (value) => {
    set({ autoplayNext: value })
    persist(get())
  },
  setAudioLanguage: (value) => {
    set({ audioLanguage: value })
    persist(get())
  },
  setSubtitleLanguage: (value) => {
    set({ subtitleLanguage: value })
    persist(get())
  },
  setStillWatching: (value) => {
    set({ stillWatching: value })
    persist(get())
  },
  setStillWatchingAfter: (value) => {
    set({ stillWatchingAfter: value })
    persist(get())
  },
  setIntroSkip: (userId, value) => {
    set({ introSkipByUser: { ...get().introSkipByUser, [userId]: value } })
    persist(get())
  },
  setPlayback: (values, userId) => {
    if (!get().hydrated) {
      // What is stored is not read yet: writing now would store defaults over it. The change is
      // shown at once and stored on top of the stored values as soon as they are read.
      set(playbackFields(withPlaybackValues(get(), values, userId)))
      void get()
        .hydrate()
        .then(() => get().setPlayback(values, userId))
      return
    }
    const current = get()
    const next = withPlaybackValues(current, values, userId)
    if (next === current) return
    set(playbackFields(next))
    persist(get())
  },
}))
