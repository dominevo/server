import {
  MEDIA_INTRO_SKIP_MODES,
  MediaSubtitleLookSchema,
  type IScopedLogger,
  type MediaPlaybackPrefs,
  type MediaPlaybackPrefsPatch,
  type MediaSeriesLanguage,
} from '@dominevo/types'
import { parseRows, type LibraryDb } from './db.js'
import {
  PLAYBACK_PREFS,
  PlaybackPrefsRowSchema,
  SERIES_LANGUAGE,
  SeriesLanguageRowSchema,
  type PlaybackPrefsRow,
  type SeriesLanguageRow,
} from './rows.js'

/** The fields of a series' language a write may name; one left out is not touched. */
export type SeriesLanguagePatch = Partial<MediaSeriesLanguage>

const NO_PREFS: MediaPlaybackPrefs = {
  autoplayNext: null,
  stillWatching: null,
  stillWatchingAfter: null,
  introSkip: null,
  audioLanguage: null,
  subtitleLanguage: null,
  subtitleLook: null,
}

export const NO_SERIES_LANGUAGE: MediaSeriesLanguage = {
  audioLanguage: null,
  subtitleMode: null,
  subtitleLanguage: null,
}

const PREF_FIELDS = [
  'autoplayNext',
  'stillWatching',
  'stillWatchingAfter',
  'introSkip',
  'audioLanguage',
  'subtitleLanguage',
  'subtitleLook',
] as const satisfies readonly (keyof MediaPlaybackPrefs)[]

const SERIES_FIELDS = [
  'audioLanguage',
  'subtitleMode',
  'subtitleLanguage',
] as const satisfies readonly (keyof MediaSeriesLanguage)[]

function toPrefs(row: PlaybackPrefsRow | undefined): MediaPlaybackPrefs {
  if (row === undefined) return NO_PREFS
  return {
    autoplayNext: row.autoplayNext ?? null,
    stillWatching: row.stillWatching ?? null,
    stillWatchingAfter: row.stillWatchingAfter ?? null,
    introSkip: MEDIA_INTRO_SKIP_MODES.find((mode) => mode === row.introSkip) ?? null,
    audioLanguage: row.audioLanguage ?? null,
    subtitleLanguage: row.subtitleLanguage ?? null,
    subtitleLook: MediaSubtitleLookSchema.safeParse(row.subtitleLook).data ?? null,
  }
}

function toSeriesLanguage(row: SeriesLanguageRow | undefined): MediaSeriesLanguage {
  if (row === undefined) return NO_SERIES_LANGUAGE
  const subtitleMode =
    row.subtitleMode === 'off' || row.subtitleMode === 'language' ? row.subtitleMode : null
  return {
    audioLanguage: row.audioLanguage ?? null,
    subtitleMode,
    subtitleLanguage: row.subtitleLanguage ?? null,
  }
}

/** `patch` with every field the stored preferences already hold taken out. */
function onlyUnsetOf(
  stored: MediaPlaybackPrefs,
  patch: MediaPlaybackPrefsPatch,
): MediaPlaybackPrefsPatch {
  const kept: Record<string, unknown> = {}
  for (const field of PREF_FIELDS) {
    if (stored[field] === null && patch[field] !== undefined) kept[field] = patch[field]
  }
  return kept
}

/**
 * What a person chose about playback, kept per user id: their preferences, and the languages they
 * picked inside each series. Every read and write names ONE user and touches only that user's row.
 */
export class PlaybackPrefs {
  private readonly locks = new Map<string, Promise<unknown>>()

  constructor(
    private readonly db: LibraryDb,
    private readonly logger: IScopedLogger,
    private readonly now: () => number,
  ) {}

  /** Serialise the read-merge-write of one row, so two writes of one person cannot interleave. */
  private async locked<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve()
    const next = previous.then(run, run)
    this.locks.set(key, next)
    try {
      return await next
    } finally {
      if (this.locks.get(key) === next) this.locks.delete(key)
    }
  }

  private invalid =
    (collection: string) =>
    (message: string): void => {
      this.logger.warn(`dropped an unreadable ${collection} row: ${message}`)
    }

  private async prefsRow(userId: string): Promise<PlaybackPrefsRow | undefined> {
    const rows = await this.db.query(PLAYBACK_PREFS, { where: { userId }, limit: 1 })
    return parseRows(PlaybackPrefsRowSchema, rows, this.invalid(PLAYBACK_PREFS))[0]
  }

  async get(userId: string): Promise<MediaPlaybackPrefs> {
    return toPrefs(await this.prefsRow(userId))
  }

  /** Write the named fields; with `onlyUnset`, only those the person never chose. Answers all of them. */
  set(
    userId: string,
    values: MediaPlaybackPrefsPatch,
    onlyUnset: boolean,
  ): Promise<MediaPlaybackPrefs> {
    return this.locked(`prefs\u0000${userId}`, async () => {
      const stored = toPrefs(await this.prefsRow(userId))
      const patch = onlyUnset ? onlyUnsetOf(stored, values) : values
      const next: MediaPlaybackPrefs = { ...stored, ...fieldsOf(patch, PREF_FIELDS) }
      if (PREF_FIELDS.every((field) => next[field] === stored[field])) return stored
      await this.db.upsertMany(
        PLAYBACK_PREFS,
        ['userId'],
        [{ userId, ...next, updatedAt: this.now() }],
      )
      return next
    })
  }

  private async seriesRow(
    userId: string,
    seriesId: string,
  ): Promise<SeriesLanguageRow | undefined> {
    const rows = await this.db.query(SERIES_LANGUAGE, { where: { userId, seriesId }, limit: 1 })
    return parseRows(SeriesLanguageRowSchema, rows, this.invalid(SERIES_LANGUAGE))[0]
  }

  async getSeriesLanguage(userId: string, seriesId: string): Promise<MediaSeriesLanguage> {
    return toSeriesLanguage(await this.seriesRow(userId, seriesId))
  }

  setSeriesLanguage(
    userId: string,
    seriesId: string,
    patch: SeriesLanguagePatch,
  ): Promise<MediaSeriesLanguage> {
    return this.locked(`series\u0000${userId}\u0000${seriesId}`, async () => {
      const stored = toSeriesLanguage(await this.seriesRow(userId, seriesId))
      const next: MediaSeriesLanguage = { ...stored, ...fieldsOf(patch, SERIES_FIELDS) }
      await this.db.upsertMany(
        SERIES_LANGUAGE,
        ['userId', 'seriesId'],
        [{ userId, seriesId, ...next, updatedAt: this.now() }],
      )
      return next
    })
  }
}

/**
 * The named fields of `patch` that carry a value. Only those: a key left out must not blank a
 * stored field, and a key that is not a field (a `userId` slipped into the input) must never
 * reach the row, where it would move the write to another person.
 */
function fieldsOf<T extends object, K extends keyof T>(patch: T, fields: readonly K[]): Partial<T> {
  const out: Partial<T> = {}
  for (const field of fields) {
    if (patch[field] !== undefined) out[field] = patch[field]
  }
  return out
}
