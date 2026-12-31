import { EpisodeTracker, type IScopedLogger } from '@dominevo/types'
import type { PendingWriterMove, WriterOnPlan } from './pending-writer-moves.js'

const HINT =
  'a continuously-recording camera never re-attaches on its own — toggle its recording switch, or restart the recorder, to apply the plan (each costs one gap on that camera)'

/**
 * What the log says about writers the plan wants on another location (D387).
 *
 * One episode per camera and profile. The set of pending moves changes from pass to pass
 * without any one camera changing: a pass plans a subset, and writers come and go. So a camera
 * is said when ITS move starts, when its destination changes and again after the renotify
 * window; the passes in between are debug. A camera this pass did not judge keeps its episode:
 * absence is not an answer. The episode ends, at info, when a pass finds the writer on the
 * location the plan names; and at debug when the camera no longer records that profile: a writer
 * that is gone has nothing left to move, and the next one starts a new episode.
 */
export class PendingMoveLog {
  readonly #episodes: EpisodeTracker<string>
  /** The cameras and profiles with an open episode: the tracker does not list its own. */
  readonly #open = new Map<string, RecordingProfile>()

  constructor(
    private readonly logger: IScopedLogger,
    now: () => number = Date.now,
  ) {
    this.#episodes = new EpisodeTracker<string>(now)
  }

  /** `recording`: every writer that is live now, whether or not this pass planned it. */
  report(
    pending: readonly PendingWriterMove[],
    onPlan: readonly WriterOnPlan[],
    recording: readonly RecordingProfile[],
  ): void {
    const live = new Set(recording.map(keyOf))
    for (const [key, writer] of this.#open) {
      if (live.has(key)) continue
      this.#open.delete(key)
      this.#episodes.end(key)
      this.logger.debug(
        'recorder placement: the camera stopped recording before its writer moved',
        {
          tags: { deviceId: writer.deviceId },
          meta: { profile: writer.profile },
        },
      )
    }
    for (const writer of onPlan) {
      this.#open.delete(keyOf(writer))
      const ended = this.#episodes.end(keyOf(writer))
      if (ended === null) continue
      this.logger.info('recorder placement: the writer of this camera is on its planned location', {
        tags: { deviceId: writer.deviceId },
        meta: {
          profile: writer.profile,
          location: writer.location,
          pendingForMs: ended.durationMs,
        },
      })
    }
    for (const move of pending) {
      this.#open.set(keyOf(move), { deviceId: move.deviceId, profile: move.profile })
      const step = this.#episodes.observe(
        keyOf(move),
        `${move.writingTo ?? 'no known location'}>${move.plannedFor}`,
      )
      const meta = {
        profile: move.profile,
        writingTo: move.writingTo,
        plannedFor: move.plannedFor,
        ...(step.kind === 'continuing' ? { pendingForMs: step.durationMs } : {}),
        hint: HINT,
      }
      this.logger[step.kind === 'repeat' ? 'debug' : 'warn'](
        'recorder placement: this camera is PLANNED for another location and its writer will not move until it next attaches',
        { tags: { deviceId: move.deviceId }, meta },
      )
    }
  }
}

/** One profile of one camera. */
export interface RecordingProfile {
  readonly deviceId: number
  readonly profile: string
}

function keyOf(writer: RecordingProfile): string {
  return `${String(writer.deviceId)}:${writer.profile}`
}
