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
 * its file. Turns are served one at a time, in the order they were asked.
 *
 *  - A turn that FAILS or times out frees the next one: the release is in a `finally`.
 *  - A turn that waited runs whole: its own time limit starts when the turn starts.
 *  - A turn asked FIRST (a person pressed Test) goes before the ones that wait, behind the one
 *    running and behind an earlier first.
 *  - The line has no fixed length and refuses nobody. Its bound is its caller's: the scheduler
 *    keeps one render per rule and camera in flight, so at most one turn waits per pair.
 */

/** What a turn is told when it starts. */
export interface ExportTurnStart {
  /** How long it waited for the turns before it. */
  readonly waitedMs: number
  /** How many were running or waiting before it when it asked. */
  readonly ahead: number
}

/** How a turn is asked. */
export interface ExportTurnAsk {
  /** Before the turns that wait. Default: behind them. */
  readonly first?: boolean
  /** Called once, when the turn cannot start at once, with how many are before it. */
  readonly onWait?: (ahead: number) => void
}

export interface ExportTurns {
  /** Run `work` when its turn comes. */
  run<T>(work: (start: ExportTurnStart) => Promise<T>, ask?: ExportTurnAsk): Promise<T>
  /** Turns asked and not started yet. */
  waiting(): number
}

export interface ExportTurnsOptions {
  readonly now: () => number
}

export function createExportTurns(options: ExportTurnsOptions): ExportTurns {
  /** The turns that wait, in the order they will start. The first `people` were asked first. */
  const line: (() => void)[] = []
  let people = 0
  let busy = false
  const next = (): void => {
    const start = line.shift()
    if (start === undefined) {
      busy = false
      return
    }
    if (people > 0) people -= 1
    start()
  }
  return {
    waiting: () => line.length,
    run: async <T>(
      work: (start: ExportTurnStart) => Promise<T>,
      ask: ExportTurnAsk = {},
    ): Promise<T> => {
      const askedAt = options.now()
      const ahead = busy ? 1 + (ask.first === true ? people : line.length) : 0
      if (busy) {
        ask.onWait?.(ahead)
        await new Promise<void>((resolve) => {
          if (ask.first === true) {
            line.splice(people, 0, resolve)
            people += 1
          } else line.push(resolve)
        })
      }
      // Handed over by the turn before it: `busy` never drops in between.
      busy = true
      try {
        return await work({ waitedMs: Math.max(0, options.now() - askedAt), ahead })
      } finally {
        next()
      }
    },
  }
}
