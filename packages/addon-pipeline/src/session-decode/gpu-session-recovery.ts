/**
 * What a decode worker does after a GPU error (D1245). Pure: the worker carries
 * the answers out, and passes the time in.
 *
 * A GPU that hung has lost its context: every later call on the same device
 * context fails, and a session that keeps using it goes on hanging the GPU. So
 * the answer is a NEW device context, a bounded number of times, and then the
 * end of the session. It is never the CPU (D1207).
 *
 * One failed filter call is not that. It is known to happen on a healthy
 * camera, just after a dial: the picture is dropped, the filter is built again
 * on the next one, and only a run of failures is taken as a GPU fault.
 *
 * A filter that cannot be CONFIGURED is not a fault at all: no picture reached
 * the GPU. It is a property of the stream or of the driver, a new device context
 * would answer the same, and the hardware can still decode with a full download.
 */

export type GpuFault =
  /** The crop and scale filter failed several times in a row. */
  | 'filter'
  /** The filter was configured, and the first surface of a dial did not pass through it. */
  | 'filter-probe'
  /** libav reported errors of the GPU or its driver, and no picture came out. */
  | 'decoder-errors'
  /** The decoder left the GPU after having worked on it. */
  | 'left-the-gpu'
  /** No new device context could be made. */
  | 'no-device'

export type GpuRecoveryStep =
  | { readonly kind: 'rebuild'; readonly attempt: number; readonly delayMs: number }
  | { readonly kind: 'give-up'; readonly rebuilds: number }

/** Where a filter call failed: before any picture reached the GPU, or on a picture. */
export type FilterFailure = 'configuration' | 'picture'

/** What a filter failure says of the run it belongs to. */
export type FilterVerdict =
  /** The picture is lost, and that is all. */
  | 'passing'
  /** The filter never configures: decode without it. */
  | 'unusable'
  | 'gpu-fault'

/** Consecutive filter failures that are a GPU fault and not a passing error. */
export const FILTER_FAILURES_BEFORE_REBUILD = 3

/**
 * libav lines about the GPU or its driver with no decoded picture between them.
 * A lost device writes at least one per picture, so this is at most 24 pictures,
 * about a second of video at 25 fps. The decoder's generic "failed to decode
 * picture" is not one of them (`isGpuFaultEvidence`).
 */
export const HARDWARE_ERRORS_BEFORE_REBUILD = 24

/**
 * Wait before each rebuild. Short on purpose: the runner ends a session that
 * gives no frame for 10 s, and all the attempts have to fit in that.
 */
export const GPU_REBUILD_DELAYS_MS: readonly number[] = [250, 1_000, 2_500]

/** A device context that lasted this long earns the full number of attempts again. */
export const GPU_HEALTHY_MS = 60_000

export class GpuSessionRecovery {
  private filterFailures = 0
  /** A failure of the run in progress was on a picture. */
  private pictureFailed = false
  private hardwareErrors = 0
  private attempts = 0
  private lastRebuildAt = 0
  private totalRebuilds = 0
  private totalFilterFailures = 0

  /** Device contexts rebuilt in this worker's life. */
  get rebuilds(): number {
    return this.totalRebuilds
  }

  /** Filter calls that failed in this worker's life. */
  get filterFailuresTotal(): number {
    return this.totalFilterFailures
  }

  noteFilterSuccess(): void {
    this.filterFailures = 0
    this.pictureFailed = false
  }

  /** A run is `unusable` only when EVERY failure in it was a configuration. */
  noteFilterFailure(where: FilterFailure): FilterVerdict {
    this.totalFilterFailures += 1
    this.filterFailures += 1
    if (where === 'picture') this.pictureFailed = true
    if (this.filterFailures < FILTER_FAILURES_BEFORE_REBUILD) return 'passing'
    return this.pictureFailed ? 'gpu-fault' : 'unusable'
  }

  /** A good picture came out of the decoder, as a surface or downloaded. */
  noteDecodedPicture(): void {
    this.hardwareErrors = 0
  }

  /** True when this error completes a run that is a GPU fault. */
  noteHardwareError(): boolean {
    this.hardwareErrors += 1
    return this.hardwareErrors >= HARDWARE_ERRORS_BEFORE_REBUILD
  }

  /** A GPU fault: what to do next. */
  noteFault(now: number): GpuRecoveryStep {
    this.noteFilterSuccess()
    this.hardwareErrors = 0
    if (this.attempts > 0 && now - this.lastRebuildAt >= GPU_HEALTHY_MS) this.attempts = 0
    const delayMs = GPU_REBUILD_DELAYS_MS[this.attempts]
    if (delayMs === undefined) return { kind: 'give-up', rebuilds: this.totalRebuilds }
    this.attempts += 1
    this.totalRebuilds += 1
    this.lastRebuildAt = now
    return { kind: 'rebuild', attempt: this.attempts, delayMs }
  }
}
