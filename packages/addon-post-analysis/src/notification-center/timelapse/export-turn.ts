/**
 * One time-lapse export at a time (planning#1742, D1348).
 *
 * ## Why
 *
 * Scheduled windows close together: three rules ending at the same hour ordered three exports in
 * the same second. Each reads hours of recordings and writes a file on the disk the databases
 * live on, and three at once took its write latency from 0.5 ms to 10-32 ms: checkpoints of
 * 6-22 s and single-row writes of seconds, for the whole hub. A time-lapse is not urgent; the
 * hub's writes are.
 *
 * ## The rule
 *
 * A render takes a TURN for the part that occupies the disk: ordering the export and waiting for
 * its file. Turns are served in the order they were asked, one at a time.
 *
 *  - A turn that FAILS or times out frees the next one: the release is in a `finally`.
 *  - A turn that waited runs whole: its own time limit starts when the turn starts.
 *  - The line is bounded ({@link TIMELAPSE_EXPORT_MAX_WAITING}). A render that finds it full is
 *    refused with {@link ExportTurnFullError}; its window stays owed and the next tick asks again.
 */

/** Renders that may wait behind the one running. Past it a render is refused, and tried again later. */
export const TIMELAPSE_EXPORT_MAX_WAITING = 16

/** What a turn is told when it starts. */
export interface ExportTurnStart {
  /** How long it waited for the turns before it. */
  readonly waitedMs: number
  /** How many were running or waiting when it asked. */
  readonly ahead: number
}

export class ExportTurnFullError extends Error {
  readonly waiting: number
  constructor(waiting: number) {
    super(`the time-lapse export line is full (${String(waiting)} waiting)`)
    this.name = 'ExportTurnFullError'
    this.waiting = waiting
  }
}

export interface ExportTurns {
  /** Run `work` when its turn comes. Rejects with {@link ExportTurnFullError} when the line is full. */
  run<T>(work: (start: ExportTurnStart) => Promise<T>): Promise<T>
  /** Turns asked and not started yet. */
  waiting(): number
}

export interface ExportTurnsOptions {
  readonly now: () => number
  readonly maxWaiting?: number
}

export function createExportTurns(options: ExportTurnsOptions): ExportTurns {
  const maxWaiting = options.maxWaiting ?? TIMELAPSE_EXPORT_MAX_WAITING
  let tail: Promise<void> = Promise.resolve()
  let waiting = 0
  let running = 0
  return {
    waiting: () => waiting,
    run: async <T>(work: (start: ExportTurnStart) => Promise<T>): Promise<T> => {
      if (waiting >= maxWaiting) throw new ExportTurnFullError(waiting)
      const askedAt = options.now()
      const ahead = waiting + running
      const before = tail
      let release: () => void = () => undefined
      tail = new Promise<void>((resolve) => {
        release = resolve
      })
      waiting += 1
      await before
      waiting -= 1
      running += 1
      try {
        return await work({ waitedMs: Math.max(0, options.now() - askedAt), ahead })
      } finally {
        running -= 1
        release()
      }
    },
  }
}
