/**
 * Which restore failures can change by themselves (planning#1508, D1232).
 *
 * A device restore that failed all its bounded rounds is reported permanent
 * and, for the failures that CAN change, still tried again every few minutes.
 * The failure says so by TYPE, never by its message:
 *
 *  - a stored state (config, meta, runtime state) that could not be read, or
 *  - a parent device that is not back yet
 *
 * carry `restoreRetryable: true`. Anything else (no class for the type, a
 * schema the config fails, a vendor refusing the dial) is not on this list: a
 * slow retry would only repeat it.
 */

/** An error that names itself retryable; the system's load refusals carry the same field. */
export interface RestoreRetryable {
  readonly restoreRetryable: true
}

/** The stored config / meta / state of a device could not be read. */
export class DeviceStateUnreadError extends Error implements RestoreRetryable {
  readonly restoreRetryable = true as const
  constructor(
    readonly deviceId: number,
    reason: string,
    options?: ErrorOptions,
  ) {
    super(`stored state of device ${deviceId} could not be read (${reason})`, options)
    this.name = 'DeviceStateUnreadError'
  }
}

/** A child's parent device is not live yet; the child follows it. */
export class ParentNotRestoredError extends Error implements RestoreRetryable {
  readonly restoreRetryable = true as const
  constructor(readonly parentDeviceId: number) {
    super(`parent device ${parentDeviceId} not restored`)
    this.name = 'ParentNotRestoredError'
  }
}

const MAX_CAUSE_DEPTH = 4

/** True when the error, or one of its causes, says it is `restoreRetryable`. */
export function isRestoreRetryableError(err: unknown): boolean {
  let current: unknown = err
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (!(current instanceof Error)) return false
    if (Reflect.get(current, 'restoreRetryable') === true) return true
    current = current.cause
  }
  return false
}
