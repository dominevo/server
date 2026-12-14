import { createHash } from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import { type AnalysisLane, type BacklogGate, LaneQueue } from './analysis-lanes.js'
import type { AuditWriter } from './audit-ledger.js'
import { fileFingerprintOf, type MarkerStore, markersOfRow } from './marker-store.js'
import {
  type MarkerDetector,
  type MarkerEpisode,
  type MarkerFinding,
  mergeFindings,
  NO_MARKERS,
  PartialDetectionError,
  type SeasonMarkerInput,
} from './markers.js'
import type { MarkerRow } from './rows.js'

const VIDEO_RETRY_KEY = ':detectors-pending'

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
  /** Decides when BACKLOG seasons may start; absent means always. */
  readonly gate?: BacklogGate
  /** The audit record: one row per season that was computed, skipped for a reason, or failed. */
  readonly audit?: AuditWriter
}

function sourceOf(detectors: ReadonlySet<string> | undefined): string | null {
  return detectors === undefined || detectors.size === 0 ? null : [...detectors].join('+')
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
  /** The detectors that filled at least one field of each episode. */
  readonly sources: ReadonlyMap<string, ReadonlySet<string>>
  /** Episodes a per-episode detector could not read: they are read again, by that detector alone. */
  readonly pending: ReadonlySet<string>
  /** Set when the season was not judged (the reason is already recorded). */
  readonly skipped?: string
}

interface DetectorRun {
  readonly findings: ReadonlyMap<string, MarkerFinding>
  readonly sources: Map<string, Set<string>>
  readonly pending: Set<string>
}

/**
 * The markers job: per season, in the background, one season at a time. A season is read only when its
 * episode files changed since the markers were stored; a season that cannot be judged stores no marker and
 * says why in the log.
 */
export class MarkerService {
  private readonly attempts = new Map<string, number>()
  private readonly lanes: LaneQueue<MarkerSeasonSource>

  constructor(private readonly deps: MarkerServiceDeps) {
    this.lanes = new LaneQueue<MarkerSeasonSource>({
      keyOf: (season) => `${season.seriesId}\u0000${season.seasonNumber}`,
      run: (season) => this.runSeason(season),
      onError: (season, error) =>
        deps.logger.warn('markers run aborted', {
          tags: { seriesId: season.seriesId, season: season.seasonNumber },
          meta: {
            reason: error instanceof Error ? error.message : String(error),
          },
        }),
      gate: deps.gate,
      logger: deps.logger,
    })
  }

  /** Queue every season, each in the lane `laneOf` names; each is skipped by the job itself when its stored markers are current. */
  sweep(
    seasons: readonly MarkerSeasonSource[],
    laneOf: (season: MarkerSeasonSource) => AnalysisLane,
  ): void {
    if (!this.deps.enabled()) return
    for (const season of seasons) this.enqueue(season, laneOf(season))
  }

  /** The post-scan entry: reads the seasons only when the job is on, so turning it on takes effect at the next scan. */
  async sweepFrom(
    seasons: () => Promise<readonly MarkerSeasonSource[]>,
    laneOf: (season: MarkerSeasonSource) => AnalysisLane,
  ): Promise<void> {
    if (!this.deps.enabled()) return
    this.sweep(await seasons(), laneOf)
  }

  enqueue(season: MarkerSeasonSource, lane: AnalysisLane = 'urgent'): void {
    this.lanes.add(season, lane)
  }

  /** Resolves when the queue is empty and nothing runs. */
  settled(): Promise<void> {
    return this.lanes.settled()
  }

  dispose(): void {
    this.lanes.dispose()
  }

  private async runSeason(season: MarkerSeasonSource): Promise<void> {
    const { logger, store } = this.deps
    const tags = { seriesId: season.seriesId, season: season.seasonNumber }
    if (!this.deps.enabled()) {
      logger.info('markers skipped', { tags, meta: { reason: 'disabled' } })
      this.note(season, 'skipped', 'disabled')
      return
    }
    const seasonFingerprint = seasonFingerprintOf(season.episodes)
    const stored = await store.rowsOf(season.episodes.map((episode) => episode.itemId))
    const current = stored.filter((row) => row.seasonFingerprint === seasonFingerprint)
    if (current.length === season.episodes.length) {
      const pending = current.filter((row) => row.detectorsPending)
      if (pending.length > 0) await this.retryPending(season, current, pending, tags)
      return
    }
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
    if (verdict.skipped !== undefined) this.note(season, 'skipped', verdict.skipped)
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
        source: sourceOf(verdict.sources.get(episode.itemId)),
        detectorsPending: verdict.pending.has(episode.itemId),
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
    if (verdict.skipped === undefined)
      this.note(season, 'ok', undefined, {
        episodes: rows.length,
        intro: rows.filter((row) => row.introStartSec !== null).length,
        credits: rows.filter((row) => row.creditsStartSec !== null).length,
      })
  }

  private note(
    season: MarkerSeasonSource,
    outcome: 'ok' | 'skipped' | 'failed',
    reason?: string,
    detail?: Readonly<Record<string, string | number | boolean>>,
  ): void {
    void this.deps.audit?.record({
      action: 'markers',
      subject: { kind: 'season', id: `${season.seriesId}:${season.seasonNumber}` },
      outcome,
      ...(reason === undefined ? {} : { reason }),
      ...(detail === undefined ? {} : { detail }),
    })
  }

  /** The episodes of a season the detectors can read, each with the audio track of the season's language. */
  private async usableOf(
    season: MarkerSeasonSource,
    language: string,
    tags: Record<string, string | number>,
  ): Promise<MarkerEpisode[]> {
    const { logger } = this.deps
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
    return usable
  }

  /**
   * Runs `detectors` in order, each seeing what the ones before decided. A per-episode detector that reports
   * a {@link PartialDetectionError} keeps what it decided: the episodes it could not read are `pending`
   * (logged with their tags) and the other detectors' findings are kept. Any other throw fails the pass.
   */
  private async runDetectors(
    detectors: readonly MarkerDetector[],
    input: SeasonMarkerInput,
    start: ReadonlyMap<string, MarkerFinding>,
    tags: Record<string, string | number>,
  ): Promise<DetectorRun> {
    let findings = start
    const sources = new Map<string, Set<string>>()
    const pending = new Set<string>()
    for (const detector of detectors) {
      let found: ReadonlyMap<string, MarkerFinding>
      try {
        found = await detector.detect(input, findings)
      } catch (error) {
        if (!(error instanceof PartialDetectionError) || detector.perEpisode !== true) throw error
        found = error.found
        for (const itemId of error.failedItemIds) {
          pending.add(itemId)
          this.deps.logger.warn(
            'markers: no marker from this detector for an episode, tried again later',
            {
              tags: { ...tags, itemId },
              meta: { detector: detector.id, reason: error.message },
            },
          )
        }
      }
      const before = findings
      findings = new Map(
        input.episodes.map((episode) => {
          const prior = before.get(episode.itemId) ?? NO_MARKERS
          const merged = mergeFindings([prior, found.get(episode.itemId) ?? NO_MARKERS])
          if (
            (prior.intro === null && merged.intro !== null) ||
            (prior.credits === null && merged.credits !== null)
          ) {
            const set = sources.get(episode.itemId) ?? new Set<string>()
            set.add(detector.id)
            sources.set(episode.itemId, set)
          }
          return [episode.itemId, merged]
        }),
      )
    }
    return { findings, sources, pending }
  }

  /**
   * The episodes a per-episode detector could not read last time: only those detectors run again, only on
   * those episodes, and only the stored row of each is rewritten. Bounded like the full pass.
   */
  private async retryPending(
    season: MarkerSeasonSource,
    current: readonly MarkerRow[],
    pending: readonly MarkerRow[],
    tags: Record<string, string | number>,
  ): Promise<void> {
    const key = `${seasonFingerprintOf(season.episodes)}${VIDEO_RETRY_KEY}`
    const tried = this.attempts.get(key) ?? 0
    if (tried >= MARKERS_MAX_ATTEMPTS) {
      this.deps.logger.debug('markers skipped', {
        tags,
        meta: {
          reason: 'failed-too-often',
          attempts: tried,
          pass: 'per-episode detectors',
        },
      })
      return
    }
    this.attempts.set(key, tried + 1)
    const language = seasonAudioLanguage(season.episodes)
    if (language === null) return
    const wanted = new Set(pending.map((row) => row.itemId))
    const episodes = (await this.usableOf(season, language, tags)).filter((episode) =>
      wanted.has(episode.itemId),
    )
    const start = new Map(
      episodes.map((episode) => {
        const row = current.find((candidate) => candidate.itemId === episode.itemId)
        return [episode.itemId, row === undefined ? NO_MARKERS : markersOfRow(row)]
      }),
    )
    const detectors = this.deps.detectors.filter((detector) => detector.perEpisode === true)
    let run: DetectorRun
    try {
      run = await this.runDetectors(
        detectors,
        { seriesId: season.seriesId, seasonNumber: season.seasonNumber, episodes },
        start,
        tags,
      )
    } catch (error) {
      this.deps.logger.warn('markers failed', {
        tags,
        meta: {
          reason: error instanceof Error ? error.message : String(error),
          pass: 'per-episode detectors',
        },
      })
      return
    }
    const rows: MarkerRow[] = pending.map((row) => {
      const finding = run.findings.get(row.itemId)
      const added = run.sources.get(row.itemId)
      const detectorsUsed = new Set([...(row.source?.split('+') ?? []), ...(added ?? [])])
      return {
        ...row,
        creditsStartSec: finding?.credits?.startSec ?? row.creditsStartSec,
        source: sourceOf(detectorsUsed),
        detectorsPending: run.pending.has(row.itemId),
        computedAt: this.deps.now(),
      }
    })
    await this.deps.store.write(rows)
    this.deps.logger.info('markers per-episode pass', {
      tags,
      meta: {
        episodes: rows.length,
        stillPending: rows.filter((row) => row.detectorsPending).length,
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
      return {
        findings: new Map(),
        audioTrack,
        sources: new Map(),
        pending: new Set(),
        skipped: reason,
      }
    }
    const language = seasonAudioLanguage(season.episodes)
    if (language === null) return none('no-audio', null)
    const usable = await this.usableOf(season, language, tags)
    if (usable.length < MARKERS_MIN_EPISODES)
      return none(`too-few-episodes (${usable.length} of ${MARKERS_MIN_EPISODES})`, language)
    const input = { seriesId: season.seriesId, seasonNumber: season.seasonNumber, episodes: usable }
    try {
      const run = await this.runDetectors(
        this.deps.detectors,
        input,
        new Map(usable.map((episode) => [episode.itemId, NO_MARKERS])),
        tags,
      )
      return { ...run, audioTrack: language }
    } catch (error) {
      logger.warn('markers failed', {
        tags,
        meta: { reason: error instanceof Error ? error.message : String(error) },
      })
      this.note(season, 'failed', error instanceof Error ? error.message : String(error))
      return 'failed'
    }
  }
}
