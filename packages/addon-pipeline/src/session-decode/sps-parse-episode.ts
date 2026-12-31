import { EpisodeTracker, type IScopedLogger } from '@dominevo/types'
import type { SpsParseReport } from './worker-protocol.js'

/**
 * A stream whose SDP extradata does not parse fails the same way on every dial, and a decode
 * worker lives for one session only: a camera that attaches on motion starts a new one every
 * few seconds. So the episode is kept here, in the process that outlives the workers, one per
 * camera: the first failure (and a change of status code) is said at warn, the repeats are
 * debug, a failure that lasts is said again after the renotify window, and the first dial that
 * parses again says so at info. Decoding goes on either way.
 */
export class SpsParseEpisodes {
  readonly #episodes: EpisodeTracker<number>
  /** Failed dials of the open episode, per camera: a change of status code is a dial too. */
  readonly #failedDials = new Map<number, number>()

  constructor(now: () => number = Date.now) {
    this.#episodes = new EpisodeTracker<number>(now)
  }

  record(deviceId: number, outcome: SpsParseReport, logger: IScopedLogger): void {
    const tags = { deviceId }
    if (outcome.status === 'parsed') {
      const ended = this.#episodes.end(deviceId)
      const failedDials = this.#failedDials.get(deviceId) ?? 0
      this.#failedDials.delete(deviceId)
      if (ended === null) return
      logger.info('decode-worker-child: SPS parse from SDP extradata works again', {
        tags,
        meta: { failedDials, failedForMs: ended.durationMs, was: ended.reason },
      })
      return
    }
    const step = this.#episodes.observe(deviceId, String(outcome.code))
    const dials = (this.#failedDials.get(deviceId) ?? 0) + 1
    this.#failedDials.set(deviceId, dials)
    const line =
      `decode-worker-child: SPS parse from SDP extradata failed (${outcome.code}) — ` +
      'decoding anyway, geometry comes from the first decoded frame'
    if (step.kind === 'repeat') logger.debug(line, { tags })
    else if (step.kind === 'continuing') {
      logger.warn(line, {
        tags,
        meta: { stillFailingForMs: step.durationMs, dials },
      })
    } else logger.warn(line, { tags })
  }
}

/** The episodes of this process: every decode session of a runner reports into it. */
export const runnerSpsParseEpisodes: SpsParseEpisodes = new SpsParseEpisodes()
