/**
 * Whether a WAL checkpoint is running RIGHT NOW on the checkpoint worker,
 * readable from the thread that serves the file without a message.
 *
 * A slow statement on the serving thread and a checkpoint that held the worker
 * were two separate lines, correlated by hand on their timestamps. The serving
 * thread cannot ask the worker while it is itself stuck in a statement, so the
 * worker writes the two instants of its pass into shared memory and the
 * serving thread reads them when it has a slow statement to report.
 *
 * Two wall-clock milliseconds, written with `Atomics`: when the last pass
 * started and when it ended. A pass is in flight while the start is later than
 * the end.
 */

const STARTED = 0
const ENDED = 1

/** The shared cells of one file's checkpoint worker. Crosses `workerData` shared, not copied. */
export type CheckpointFlight = SharedArrayBuffer

/** How a stretch of time on the serving thread relates to the worker's passes. */
export type CheckpointOverlap = 'in-flight' | 'ended-during' | 'none'

export interface CheckpointOverlapReading {
  readonly checkpoint: CheckpointOverlap
  /** How long the pass had run (in flight) or ran (ended during); absent for `none`. */
  readonly checkpointMs?: number
}

export function createCheckpointFlight(): CheckpointFlight {
  return new SharedArrayBuffer(2 * BigInt64Array.BYTES_PER_ELEMENT)
}

export function isCheckpointFlight(value: unknown): value is CheckpointFlight {
  return (
    value instanceof SharedArrayBuffer && value.byteLength === 2 * BigInt64Array.BYTES_PER_ELEMENT
  )
}

export function markCheckpointStart(flight: CheckpointFlight, nowMs: number): void {
  Atomics.store(new BigInt64Array(flight), STARTED, BigInt(Math.round(nowMs)))
}

export function markCheckpointEnd(flight: CheckpointFlight, nowMs: number): void {
  Atomics.store(new BigInt64Array(flight), ENDED, BigInt(Math.round(nowMs)))
}

/**
 * What the worker was doing over `[fromMs, toMs]` of the serving thread's
 * time. Only the LAST pass is known: a pass that ended before `fromMs` and
 * was not followed by another reads as `none`.
 */
export function checkpointOverlap(
  flight: CheckpointFlight,
  fromMs: number,
  toMs: number,
): CheckpointOverlapReading {
  const cells = new BigInt64Array(flight)
  const started = Number(Atomics.load(cells, STARTED))
  const ended = Number(Atomics.load(cells, ENDED))
  if (started === 0) return { checkpoint: 'none' }
  if (started > ended) {
    return { checkpoint: 'in-flight', checkpointMs: Math.max(0, Math.round(toMs - started)) }
  }
  if (ended >= fromMs) {
    return { checkpoint: 'ended-during', checkpointMs: Math.max(0, ended - started) }
  }
  return { checkpoint: 'none' }
}
