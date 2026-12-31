import { EpisodeTracker, type IScopedLogger } from '@dominevo/types'
import type { SpsParseReport } from './worker-protocol.js'

/**
 * A stream whose SDP extradata does not parse fails the same way on every dial, and a decode
 * worker lives for one session only: a camera that attaches on motion starts a new one every
 * few seconds. So the episode is kept here, in the process that outlives the workers, one per
 * camera and stream (two profiles of a camera are two streams: one may parse while the other does
 * not, and one episode for both would end and start at every dial): the first failure (and a change of status code) is said at warn, the repeats are
 * debug, a failure that lasts is said again after the renotify window, and the first dial that
 * parses again says so at info. Decoding goes on either way.
 */
/** The stream a decode session reads: one profile of one camera, named by the first part of its path. */
export interface SpsParseStream {
  readonly deviceId: number
  readonly stream: string
}

/** The stream of a dial. What follows the first part of the path is the intent of this dial. */
export function spsParseStreamOf(source: {
  readonly deviceId: number
  readonly restreamUrl: string
}): SpsParseStream {
  const path = source.restreamUrl.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*\//i, '')
  return { deviceId: source.deviceId, stream: path.split(/[/?#]/)[0] ?? '' }
}

export class SpsParseEpisodes {
  readonly #episodes: EpisodeTracker<string>
  /** Failed dials of the open episode, per camera: a change of status code is a dial too. */
  readonly #failedDials = new Map<string, number>()

  constructor(now: () => number = Date.now) {
    this.#episodes = new EpisodeTracker<string>(now)
  }

  record(stream: SpsParseStream, outcome: SpsParseReport, logger: IScopedLogger): void {
    const { deviceId } = stream
    // The stream's name is a key only: it is the token of its address and is never written.
    const key = `${String(deviceId)}:${stream.stream}`
    const tags = { deviceId }
    if (outcome.status === 'parsed') {
      const ended = this.#episodes.end(key)
      const failedDials = this.#failedDials.get(key) ?? 0
      this.#failedDials.delete(key)
      if (ended === null) return
      logger.info('decode-worker-child: SPS parse from SDP extradata works again', {
        tags,
        meta: { failedDials, failedForMs: ended.durationMs, was: ended.reason },
      })
      return
    }
    const step = this.#episodes.observe(key, String(outcome.code))
    const dials = (this.#failedDials.get(key) ?? 0) + 1
    this.#failedDials.set(key, dials)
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
