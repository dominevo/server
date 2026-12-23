/**
 * The stored-metadata load a worker builds a device from (D677, amended).
 *
 * `deviceManager.loadMeta` answers the device's row: its stored type, name,
 * fold and disabled flag. A load that ANSWERED `null` means the fleet holds no
 * row (an allocated id always leaves one, so the device builds as a first
 * create). A load that FAILED says nothing about the row: building from the
 * placeholder (type Generic, name = stableId, no fold) would pick a class from
 * a guess, and `register` then PERSISTS that guess over the stored type and an
 * unset name. So a build whose read did not answer is REFUSED, by name, with
 * `tags.deviceId` — the bounded restore retry re-reads (D49, D391).
 */
import type { DeviceMeta, IScopedLogger, RestoreRetryable } from '@dominevo/types'

/** Where the load was for — named on the refusal line. */
export type DeviceMetaLoadPhase = 'create' | 'accessory-child' | 'rebuild'

/** A device build refused because its stored metadata could not be read. */
export class DeviceMetaLoadError extends Error implements RestoreRetryable {
  /** A read that did not answer can answer later: the restore retries it slowly. */
  readonly restoreRetryable = true as const
  constructor(
    readonly deviceId: number,
    reason: string,
    options?: ErrorOptions,
  ) {
    super(
      `metadata of device ${deviceId} could not be loaded (${reason}) — ` +
        'the device is not built from a guessed type and name',
      options,
    )
    this.name = 'DeviceMetaLoadError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Documented type boundary: the answer crossed a process boundary as an
 * object. Its fields are not re-validated here — the hub wrote them and the
 * consumers read the few they need.
 */
function isDeviceMeta(value: unknown): value is DeviceMeta {
  return isRecord(value)
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export interface DeviceMetaLoadTarget {
  readonly deviceId: number
  readonly stableId: string
  readonly phase: DeviceMetaLoadPhase
}

/**
 * Load the device's stored metadata. `null` (or `undefined`) is an answered
 * "no row" and builds as a first create; a throw, or an answer that is not an
 * object, throws {@link DeviceMetaLoadError} after one warn naming the device.
 */
export async function loadDeviceMetaOrRefuse(
  load: () => Promise<unknown>,
  logger: IScopedLogger,
  target: DeviceMetaLoadTarget,
): Promise<DeviceMeta | null> {
  const refuse = (reason: string, cause?: unknown): never => {
    logger.warn('loadMeta failed — device build refused, never built from a guessed type (D677)', {
      tags: { deviceId: target.deviceId, stableId: target.stableId },
      meta: { phase: target.phase, error: reason },
    })
    throw new DeviceMetaLoadError(
      target.deviceId,
      reason,
      cause === undefined ? undefined : { cause },
    )
  }
  let answer: unknown
  try {
    answer = await load()
  } catch (err: unknown) {
    return refuse(errorMessage(err), err)
  }
  if (answer === null || answer === undefined) return null
  if (!isDeviceMeta(answer)) return refuse(`answered ${typeof answer}`)
  return answer
}
