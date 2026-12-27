/**
 * One expensive read shared by everybody who asks before it starts (planning#765).
 *
 * A caller never gets an answer older than their question: the browsers ask because something just
 * changed, so handing them the read of half a second ago would leave them with what was. Whoever asks
 * while a read is on its way waits for the next one. Two starts are at least a second apart, and there
 * is no second one beside it, with one exception: a read that has not ended after `LOST_READ_MS` is
 * given up, or a call that hangs would stop every later one.
 */

/** Whoever asks within this of each other shares a read: one change reaches every page at once. */
export const GATHER_MS = 25
export const READ_EVERY_MS = 1_000
/** Nobody waits longer than this: "could not be read" is an answer, a page that hangs is not. */
export const READ_TIMEOUT_MS = 10_000
/** A read that has not ended by now never will: the next one no longer waits for it. */
export const LOST_READ_MS = 60_000

export interface SharedReadClock {
  readonly now: () => number
  /** Runs `run` in `ms`, unless what it returns is called first. */
  readonly after: (ms: number, run: () => void) => () => void
}

export const REAL_CLOCK: SharedReadClock = {
  now: Date.now,
  after: (ms, run) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

/** `work`, or what `late` does when it takes longer than `ms`. */
function inTime<T>(
  work: Promise<T>,
  ms: number,
  clock: SharedReadClock,
  late: (resolve: (value: T) => void, reject: (reason: Error) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = clock.after(ms, () => late(resolve, reject))
    work.then(resolve, reject).finally(cancel)
  })
}

/** `work`, refused when it takes longer than anybody waits. */
export const readInTime = <T>(work: Promise<T>, clock: SharedReadClock): Promise<T> =>
  inTime(work, READ_TIMEOUT_MS, clock, (_, refuse) =>
    refuse(new Error('the house could not be read in time')),
  )

export function sharedRead<T>(
  read: () => Promise<T>,
  clock: SharedReadClock,
  everyMs: number = READ_EVERY_MS,
): () => Promise<T> {
  let gathering: Promise<T> | null = null
  let running: Promise<void> = Promise.resolve()
  let lastStart = Number.NEGATIVE_INFINITY

  const start = (): Promise<T> => {
    gathering = null
    lastStart = clock.now()
    const answer = read()
    const ended = answer.then(
      () => undefined,
      () => undefined,
    )
    running = inTime(ended, LOST_READ_MS, clock, (giveUp) => giveUp(undefined))
    return answer
  }
  const next = async (): Promise<T> => {
    const wait = Math.max(GATHER_MS, lastStart + everyMs - clock.now())
    await new Promise<void>((resolve) => clock.after(wait, resolve))
    await running
    return start()
  }
  return () => {
    gathering ??= next()
    return readInTime(gathering, clock)
  }
}
