import type { IScopedLogger, MediaMarkers } from '@dominevo/types'
import {
  alignFingerprints,
  consensusOf,
  fingerprintOf,
  type AlignedRun,
  type Consensus,
  type Fingerprint,
} from './markers-audio.js'

/** The share of the episode read from the start for the opening, and from its end for the ending. */
export const HEAD_FRACTION = 0.25
export const TAIL_FRACTION = 0.15
/** An episode is compared with at most this many neighbours of its season. */
export const MAX_NEIGHBOURS = 4
/** Votes whose run starts within this many seconds of each other agree. */
export const VOTE_TOLERANCE_SEC = 4
export const INTRO_MIN_SEC = 15
export const INTRO_MAX_SEC = 120
export const CREDITS_MIN_SEC = 30
export const CREDITS_MAX_SEC = 120

/** One episode of a season, as a detector needs it. */
export interface MarkerEpisode {
  readonly itemId: string
  readonly path: string
  readonly durationSec: number
  /** Which audio stream to read, counted among the file's audio streams (`-map 0:a:N`). */
  readonly audioOrdinal: number
}

export interface SeasonMarkerInput {
  /** Series id and season number, for logging. */
  readonly seriesId: string
  readonly seasonNumber: number
  /** In episode order. */
  readonly episodes: readonly MarkerEpisode[]
}

/** `MediaMarkers`, as one detector found it: a field the detector could not decide stays `null`. */
export type MarkerFinding = MediaMarkers

export const NO_MARKERS: MarkerFinding = { intro: null, credits: null }

/**
 * A source of markers for a whole season. The audio detector is the first; a detector of another kind (a
 * video one that finds an ending the audio could not) is added to the list and only fills what the ones
 * before it left `null`.
 */
export interface MarkerDetector {
  readonly id: string
  /**
   * `true` when the detector judges each episode on its own (no season consensus): a failure on one episode
   * is then reported as a {@link PartialDetectionError}, and only that episode is read again later.
   */
  readonly perEpisode?: boolean
  /**
   * `prior` is what the detectors before this one decided (by item id); a detector may skip the work for a
   * field that is already filled. A file that cannot be read THROWS: the season is then not stored, so it is
   * tried again, instead of being recorded as "no marker".
   */
  detect(
    input: SeasonMarkerInput,
    prior: ReadonlyMap<string, MarkerFinding>,
  ): Promise<ReadonlyMap<string, MarkerFinding>>
}

/**
 * A per-episode detector that decided some episodes and could not read others. `found` is what it did
 * decide; `failedItemIds` are the episodes to try again (for this detector only).
 */
export class PartialDetectionError extends Error {
  constructor(
    message: string,
    readonly found: ReadonlyMap<string, MarkerFinding>,
    readonly failedItemIds: readonly string[],
  ) {
    super(message)
    this.name = 'PartialDetectionError'
  }
}

/** The first detector to decide a field wins it; nothing is invented when none does. */
export function mergeFindings(findings: readonly MarkerFinding[]): MarkerFinding {
  return {
    intro: findings.find((finding) => finding.intro !== null)?.intro ?? null,
    credits: findings.find((finding) => finding.credits !== null)?.credits ?? null,
  }
}

/** Votes needed from `neighbours` compared episodes: 3 of 4; with fewer, all but one and at least 2. */
export function votesRequired(neighbours: number): number {
  return Math.max(2, Math.min(3, neighbours - 1))
}

export interface RunBounds {
  readonly minSec: number
  readonly maxSec: number
  /** The window the run must lie inside, in seconds of the episode. */
  readonly windowStartSec: number
  readonly windowEndSec: number
}

/** The consensus run in episode seconds, or `null` when too few neighbours agree or the run is out of bounds. */
export function acceptRun(
  consensus: Consensus | null,
  neighbours: number,
  bounds: RunBounds,
): { readonly startSec: number; readonly endSec: number } | null {
  if (consensus === null || consensus.votes < votesRequired(neighbours)) return null
  const startSec = consensus.startSec + bounds.windowStartSec
  const endSec = consensus.endSec + bounds.windowStartSec
  const length = endSec - startSec
  if (length < bounds.minSec || length > bounds.maxSec) return null
  if (startSec < bounds.windowStartSec || endSec > bounds.windowEndSec) return null
  return { startSec, endSec }
}

export interface AudioWindowJob {
  readonly inputPath: string
  readonly audioOrdinal: number
  readonly startSec: number
  readonly durationSec: number
}

/** The swappable door: ffmpeg in production (8 kHz mono PCM), a synthetic signal in a spec. */
export type AudioWindowReader = (job: AudioWindowJob) => Promise<Int16Array>

/** Neighbours of `index` in episode order, nearest first, alternating before and after. */
export function neighboursOf(index: number, count: number): number[] {
  const out: number[] = []
  for (let distance = 1; out.length < Math.min(MAX_NEIGHBOURS, count - 1); distance += 1) {
    if (index - distance >= 0) out.push(index - distance)
    if (out.length < MAX_NEIGHBOURS && index + distance < count) out.push(index + distance)
  }
  return out.slice(0, MAX_NEIGHBOURS)
}

interface EpisodeWindows {
  readonly episode: MarkerEpisode
  readonly headSec: number
  readonly tailStartSec: number
  readonly head: Fingerprint
  readonly tail: Fingerprint
}

/** Markers are kept to a tenth of a second. */
function round1(seconds: number): number {
  return Math.round(seconds * 10) / 10
}

function swapped(run: AlignedRun): AlignedRun {
  return {
    aStartSec: run.bStartSec,
    aEndSec: run.bEndSec,
    bStartSec: run.aStartSec,
    bEndSec: run.aEndSec,
    density: run.density,
  }
}

/**
 * Markers from the audio the episodes of one season share: the opening theme and the ending theme repeat,
 * so the longest stretch each episode shares with its neighbours, agreed by several of them, is the marker.
 */
export function createAudioMarkerDetector(deps: {
  readonly read: AudioWindowReader
  readonly logger: IScopedLogger
}): MarkerDetector {
  const { read, logger } = deps

  /** Both windows of one episode; throws when ffmpeg fails or answers no audio at all. */
  async function windowsOf(episode: MarkerEpisode): Promise<EpisodeWindows> {
    const headSec = episode.durationSec * HEAD_FRACTION
    const tailStartSec = episode.durationSec * (1 - TAIL_FRACTION)
    const windowOf = async (startSec: number, durationSec: number): Promise<Fingerprint> => {
      const pcm = await read({
        inputPath: episode.path,
        audioOrdinal: episode.audioOrdinal,
        startSec,
        durationSec,
      })
      const fingerprint = fingerprintOf(pcm)
      if (fingerprint.hashes.length === 0) throw new Error('ffmpeg answered no audio')
      return fingerprint
    }
    return {
      episode,
      headSec,
      tailStartSec,
      head: await windowOf(0, headSec),
      tail: await windowOf(tailStartSec, episode.durationSec - tailStartSec),
    }
  }

  return {
    id: 'audio',
    async detect(input) {
      const seasonTags = { seriesId: input.seriesId, season: input.seasonNumber }
      const usable: EpisodeWindows[] = []
      const unreadable: string[] = []
      // One episode at a time: each read is an ffmpeg, and they share the machine with the streams.
      for (const episode of input.episodes) {
        try {
          usable.push(await windowsOf(episode))
        } catch (error) {
          unreadable.push(episode.itemId)
          logger.warn('markers: an episode could not be read', {
            tags: { ...seasonTags, itemId: episode.itemId },
            meta: { reason: error instanceof Error ? error.message : String(error) },
          })
        }
      }
      // A season judged on the episodes that happened to read would be stored as "no marker" for the rest and
      // never looked at again: it fails instead, nothing is stored, and the next scan tries again (bounded).
      if (unreadable.length > 0)
        throw new Error(`${unreadable.length} of ${input.episodes.length} episodes unreadable`)
      const found = new Map<string, MarkerFinding>()
      const memo = new Map<string, AlignedRun | null>()
      const runOf = async (
        window: 'head' | 'tail',
        from: number,
        to: number,
      ): Promise<AlignedRun | null> => {
        // A pair is aligned once, from the earlier episode; the other direction is the same run, swapped.
        const lo = Math.min(from, to)
        const hi = Math.max(from, to)
        const key = `${window}:${lo}:${hi}`
        const a = usable[lo]
        const b = usable[hi]
        if (a === undefined || b === undefined) return null
        if (!memo.has(key)) memo.set(key, await alignFingerprints(a[window], b[window]))
        const run = memo.get(key) ?? null
        return run !== null && from > to ? swapped(run) : run
      }
      for (const [index, windows] of usable.entries()) {
        const neighbours = neighboursOf(index, usable.length)
        const decide = async (
          window: 'head' | 'tail',
          bounds: RunBounds,
        ): Promise<{ readonly startSec: number; readonly endSec: number } | null> => {
          const runs: (AlignedRun | null)[] = []
          for (const other of neighbours) runs.push(await runOf(window, index, other))
          return acceptRun(consensusOf(runs, VOTE_TOLERANCE_SEC), neighbours.length, bounds)
        }
        const intro = await decide('head', {
          minSec: INTRO_MIN_SEC,
          maxSec: INTRO_MAX_SEC,
          windowStartSec: 0,
          windowEndSec: windows.headSec,
        })
        const credits = await decide('tail', {
          minSec: CREDITS_MIN_SEC,
          maxSec: CREDITS_MAX_SEC,
          windowStartSec: windows.tailStartSec,
          windowEndSec: windows.episode.durationSec,
        })
        found.set(windows.episode.itemId, {
          intro:
            intro === null
              ? null
              : { startSec: round1(intro.startSec), endSec: round1(intro.endSec) },
          credits: credits === null ? null : { startSec: round1(credits.startSec) },
        })
      }
      return found
    },
  }
}
