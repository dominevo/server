/**
 * The stored-config load a worker builds a device from, or patches one with
 * (D677, amended).
 *
 * `deviceManager.loadConfig` answers the device's stored config, `{}` when the
 * device has none. A load that FAILED is not an empty config: building from
 * `{}` runs the provider on schema defaults, the accessory self-heal then
 * persists the parent's projection over the operator's fields, and a derived
 * patch is merged over nothing, so the rebuilt device loses every field the
 * patch did not carry. So a build or a patch whose read did not answer is
 * REFUSED, by name, with `tags.deviceId` (D49, D391).
 */
import type { IScopedLogger, RestoreRetryable } from '@dominevo/types'

/** Where the load was for — named on the refusal line. */
export type DeviceConfigLoadPhase = 'create' | 'accessory-child' | 'apply-derived-spec'

/** A device build or patch refused because its stored config could not be read. */
export class DeviceConfigLoadError extends Error implements RestoreRetryable {
  /** A read that did not answer can answer later: the restore retries it slowly. */
  readonly restoreRetryable = true as const
  constructor(
    readonly deviceId: number,
    reason: string,
    options?: ErrorOptions,
  ) {
    super(
      `config of device ${deviceId} could not be loaded (${reason}) — ` +
        'the device is not built or patched from an empty config',
      options,
    )
    this.name = 'DeviceConfigLoadError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export interface DeviceConfigLoadTarget {
  readonly deviceId: number
  readonly phase: DeviceConfigLoadPhase
  /** Absent for a patch that names only the id. */
  readonly stableId?: string
}

/**
 * Load the device's stored config, or throw {@link DeviceConfigLoadError}
 * after one warn naming the device. An answer that is not an object is a
 * failed load too (the hub answers `{}` for a device without config).
 */
export async function loadDeviceConfigOrRefuse(
  load: () => Promise<unknown>,
  logger: IScopedLogger,
  target: DeviceConfigLoadTarget,
): Promise<Record<string, unknown>> {
  const refuse = (reason: string, cause?: unknown): never => {
    logger.warn('loadConfig failed — device build refused, never run from an empty config (D677)', {
      tags: {
        deviceId: target.deviceId,
        ...(target.stableId !== undefined ? { stableId: target.stableId } : {}),
      },
      meta: { phase: target.phase, error: reason },
    })
    throw new DeviceConfigLoadError(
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
  if (!isRecord(answer)) return refuse(`answered ${answer === null ? 'null' : typeof answer}`)
  return answer
}
