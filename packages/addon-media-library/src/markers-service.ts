import { createHash } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import { fileFingerprintOf, type MarkerStore } from './marker-store.js'
import {
  mergeFindings,
  NO_MARKERS,
  type MarkerDetector,
  type MarkerEpisode,
  type MarkerFinding,
} from './markers.js'
import type { MarkerRow } from './rows.js'

/** A season is tried again on the next scan after an unexpected failure, this many times in all per run. */
export const MARKERS_MAX_ATTEMPTS = 3
/** A season needs at least this many usable episodes: every one is judged by at least two neighbours. */
export const MARKERS_MIN_EPISODES = 3
/** The language a stream names none for. */
const UNDETERMINED = 'und'

export interface AudioStreamFact {
  readonly language: string | null
  readonly isDefault: boolean
}

/** One catalogued episode file, as the marker job sees it. */
export interface MarkerSourceEpisode {
  readonly itemId: string
  readonly episodeNumber: number
  readonly path: string
  readonly sizeBytes: number
  readonly mtimeMs: number
  /** `null` when the probe could not read it. */
  readonly durationSec: number | null
  /** The file's audio streams in file order. */
  readonly audio: readonly AudioStreamFact[]
}

export interface MarkerSeasonSource {
  readonly seriesId: string
  readonly seasonNumber: number
  readonly episodes: readonly MarkerSourceEpisode[]
}

export interface MarkerServiceDeps {
  readonly store: MarkerStore
  /** Tried in order; a field the first leaves `null` is filled by a later one. */
  readonly detectors: readonly MarkerDetector[]
  readonly enabled: () => boolean
  /** `false` when the file is no longer inside the library roots (checked right before ffmpeg reads it). */
  readonly inRoots: (path: string) => Promise<boolean>
  readonly logger: IScopedLogger
  readonly now: () => number
}

function languageOf(stream: AudioStreamFact): string {
  return stream.language === null || stream.language === '' ? UNDETERMINED : stream.language
}

/** The language the episode plays by default: its default stream, else its first. */
function defaultLanguageOf(audio: readonly AudioStreamFact[]): string | null {
  const stream = audio.find((candidate) => candidate.isDefault) ?? audio[0]
  return stream === undefined ? null : languageOf(stream)
}

/** The ordinal among the file's audio streams of the one in `language`, the default one when several. */
function ordinalOfLanguage(audio: readonly AudioStreamFact[], language: string): number | null {
  const matching = audio.flatMap((stream, ordinal) =>
    languageOf(stream) === language ? [{ stream, ordinal }] : [],
  )
  return (matching.find((entry) => entry.stream.isDefault) ?? matching[0])?.ordinal ?? null
}

/**
 * The one audio language the whole season is read in (the most common default language; ties go to the
 * alphabetically first), or `null` when no episode has audio. Every episode is read in the same track, or
 * not at all: two episodes in different languages share no sound.
 */
export function seasonAudioLanguage(episodes: readonly MarkerSourceEpisode[]): string | null {
  const counts = new Map<string, number>()
  for (const episode of episodes) {
    const language = defaultLanguageOf(episode.audio)
    if (language !== null) counts.set(language, (counts.get(language) ?? 0) + 1)
  }
  const ranked = [...counts.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return ranked[0]?.[0] ?? null
}

/** What the season's files are, as one string: any episode file that changes changes it. */
export function seasonFingerprintOf(episodes: readonly MarkerSourceEpisode[]): string {
  const parts = episodes
    .map((episode) => `${episode.itemId}|${fileFingerprintOf(episode)}`)
    .toSorted()
  return createHash('sha1').update(parts.join('\n')).digest('hex')
}

interface Verdict {
  readonly findings: ReadonlyMap<string, MarkerFinding>
  readonly audioTrack: string | null
}

/**
 * The markers job: per season, in the background, one season at a time. A season is read only when its
 * episode files changed since the markers were stored; a season that cannot be judged stores no marker and
 * says why in the log.
 */
export class MarkerService {
  private readonly queue: MarkerSeasonSource[] = []
  private readonly queued = new Set<string>()
  private readonly attempts = new Map<string, number>()
  private running = false
  private idle: Promise<void> = Promise.resolve()

  constructor(private readonly deps: MarkerServiceDeps) {}

  /** Queue every season; each is skipped by the job itself when its stored markers are current. */
  sweep(seasons: readonly MarkerSeasonSource[]): void {
    if (!this.deps.enabled()) return
    for (const season of seasons) this.enqueue(season)
  }

  /** The post-scan entry: reads the seasons only when the job is on, so turning it on takes effect at the next scan. */
  async sweepFrom(seasons: () => Promise<readonly MarkerSeasonSource[]>): Promise<void> {
    if (!this.deps.enabled()) return
    this.sweep(await seasons())
  }

  enqueue(season: MarkerSeasonSource): void {
    const key = `${season.seriesId}\u0000${season.seasonNumber}`
    if (this.queued.has(key)) return
    this.queued.add(key)
    this.queue.push(season)
    if (!this.running) {
      this.running = true
      this.idle = this.drain()
    }
  }

  /** Resolves when the queue is empty and nothing runs. */
  settled(): Promise<void> {
    return this.idle
  }

  private async drain(): Promise<void> {
    try {
      for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
        try {
          await this.runSeason(next)
        } catch (error) {
          this.deps.logger.warn('markers run aborted', {
            tags: { seriesId: next.seriesId, season: next.seasonNumber },
            meta: { reason: error instanceof Error ? error.message : String(error) },
          })
        } finally {
          this.queued.delete(`${next.seriesId}\u0000${next.seasonNumber}`)
        }
      }
    } finally {
      this.running = false
    }
  }

  private async runSeason(season: MarkerSeasonSource): Promise<void> {
    const { logger, store } = this.deps
    const tags = { seriesId: season.seriesId, season: season.seasonNumber }
    if (!this.deps.enabled()) {
      logger.info('markers skipped', { tags, meta: { reason: 'disabled' } })
      return
    }
    const seasonFingerprint = seasonFingerprintOf(season.episodes)
    const stored = await store.rowsOf(season.episodes.map((episode) => episode.itemId))
    const current = stored.filter((row) => row.seasonFingerprint === seasonFingerprint)
    if (current.length === season.episodes.length) return
    const tried = this.attempts.get(seasonFingerprint) ?? 0
    if (tried >= MARKERS_MAX_ATTEMPTS) {
      logger.debug('markers skipped', {
        tags,
        meta: { reason: 'failed-too-often', attempts: tried },
      })
      return
    }
    const verdict = await this.judge(season, tags)
    if (verdict === 'failed') {
      this.attempts.set(seasonFingerprint, tried + 1)
      return
    }
    const computedAt = this.deps.now()
    const rows: MarkerRow[] = season.episodes.map((episode) => {
      const finding = verdict.findings.get(episode.itemId) ?? NO_MARKERS
      return {
        itemId: episode.itemId,
        seasonFingerprint,
        fileFingerprint: fileFingerprintOf(episode),
        introStartSec: finding.intro?.startSec ?? null,
        introEndSec: finding.intro?.endSec ?? null,
        creditsStartSec: finding.credits?.startSec ?? null,
        audioTrack: verdict.audioTrack,
        source: finding.intro === null && finding.credits === null ? null : 'audio',
        computedAt,
      }
    })
    await store.write(rows)
    logger.info('markers computed', {
      tags,
      meta: {
        episodes: rows.length,
        intro: rows.filter((row) => row.introStartSec !== null).length,
        credits: rows.filter((row) => row.creditsStartSec !== null).length,
        audioTrack: verdict.audioTrack ?? 'none',
      },
    })
  }

  /** The findings of a season, an empty verdict (with the reason logged) when it cannot be judged, or `failed`. */
  private async judge(
    season: MarkerSeasonSource,
    tags: Record<string, string | number>,
  ): Promise<Verdict | 'failed'> {
    const { logger } = this.deps
    const none = (reason: string, audioTrack: string | null): Verdict => {
      logger.info('markers skipped', { tags, meta: { reason } })
      return { findings: new Map(), audioTrack }
    }
    const language = seasonAudioLanguage(season.episodes)
    if (language === null) return none('no-audio', null)
    const usable: MarkerEpisode[] = []
    for (const episode of [...season.episodes].toSorted(
      (a, b) => a.episodeNumber - b.episodeNumber,
    )) {
      const itemTags = { ...tags, itemId: episode.itemId }
      const ordinal = ordinalOfLanguage(episode.audio, language)
      if (episode.durationSec === null || episode.durationSec <= 0) {
        logger.info('markers: an episode is left out', {
          tags: itemTags,
          meta: { reason: 'no-duration' },
        })
      } else if (ordinal === null) {
        logger.info('markers: an episode is left out', {
          tags: itemTags,
          meta: { reason: 'no-matching-audio', language },
        })
      } else if (!(await this.deps.inRoots(episode.path))) {
        logger.warn('markers: an episode is left out', {
          tags: itemTags,
          meta: { reason: 'outside-roots' },
        })
      } else {
        usable.push({
          itemId: episode.itemId,
          path: episode.path,
          durationSec: episode.durationSec,
          audioOrdinal: ordinal,
        })
      }
    }
    if (usable.length < MARKERS_MIN_EPISODES)
      return none(`too-few-episodes (${usable.length} of ${MARKERS_MIN_EPISODES})`, language)
    const input = { seriesId: season.seriesId, seasonNumber: season.seasonNumber, episodes: usable }
    // Each detector sees what the ones before it decided and only has to fill what is still null.
    let findings: ReadonlyMap<string, MarkerFinding> = new Map(
      usable.map((episode) => [episode.itemId, NO_MARKERS]),
    )
    try {
      for (const detector of this.deps.detectors) {
        const found = await detector.detect(input, findings)
        findings = new Map(
          usable.map((episode) => [
            episode.itemId,
            mergeFindings([
              findings.get(episode.itemId) ?? NO_MARKERS,
              found.get(episode.itemId) ?? NO_MARKERS,
            ]),
          ]),
        )
      }
    } catch (error) {
      logger.warn('markers failed', {
        tags,
        meta: { reason: error instanceof Error ? error.message : String(error) },
      })
      return 'failed'
    }
    return { findings, audioTrack: language }
  }
}
