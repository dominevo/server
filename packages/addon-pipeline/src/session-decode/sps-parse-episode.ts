import { EpisodeTracker } from '@dominevo/types'
import type { SpsParseOutcome } from './pull-demuxer-open.js'
import type { WorkerLogLevel } from './worker-protocol.js'

/**
 * A stream whose SDP extradata does not parse fails the same way on every dial. That is one
 * episode: the first failure (and a change of status code) is said at warn, the repeats are
 * debug, and the first dial that parses again says so at info. Decoding goes on either way.
 */
export class SpsParseEpisode {
  readonly #episode: EpisodeTracker<'sps'>

  constructor(
    private readonly emit: (line: string, level?: WorkerLogLevel) => void,
    now: () => number = Date.now,
  ) {
    this.#episode = new EpisodeTracker<'sps'>(now)
  }

  record(outcome: SpsParseOutcome): void {
    if (outcome.status === 'not-attempted') return
    if (outcome.status === 'parsed') {
      const ended = this.#episode.end('sps')
      if (ended === null) return
      this.emit(
        `decode-worker-child: SPS parse from SDP extradata works again after ${ended.repeats + 1} failed dials\n`,
        'info',
      )
      return
    }
    const step = this.#episode.observe('sps', String(outcome.code))
    const line =
      `decode-worker-child: SPS parse from SDP extradata failed (${outcome.code}) — ` +
      'decoding anyway, geometry comes from the first decoded frame\n'
    if (step.kind === 'repeat') this.emit(line, 'debug')
    else if (step.kind === 'continuing')
      this.emit(
        `${line.trimEnd()} [still failing after ${Math.round(step.durationMs / 60_000)} min, ${step.repeats + 1} dials]\n`,
        'warn',
      )
    else this.emit(line, 'warn')
  }
}
