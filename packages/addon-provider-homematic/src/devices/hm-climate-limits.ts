import type { ClimateControlStatus } from '@dominevo/types'
import type { HmDevice } from 'nodehomematic'

/** The datapoint a thermostat's setpoint is written to; its description carries MIN and MAX. */
const SETPOINT_PARAMETER = 'SET_POINT_TEMPERATURE'

/** The writable range of a thermostat's setpoint, Celsius. `null` = the device does not report it. */
export interface HmClimateLimits {
  readonly minTemp: number | null
  readonly maxTemp: number | null
  readonly tempStep: number | null
}

function finite(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) ? value : null
}

/**
 * The limits of ONE thermostat, read from the description of its own setpoint datapoint (the
 * MIN and MAX the CCU reports for it). A limit the description does not carry is `null`, never
 * a default range. Two things are NOT read from the device: `step` is the caller's, the fixed
 * 0.5 of the hardware as the library states it, and MAX is published as reported, although the
 * description cannot say whether its top value is a special one (fully open): the library does
 * not expose the special values.
 *
 * The description's MIN is the off setpoint (`climateOffSetpointC`: a target at or below it
 * decodes as `off`), so it is not a temperature. The lowest one is a step above it, and without
 * a known step there is no minimum to name.
 *
 * Returns `null` when the description cannot be read at all (CCU not connected, channel not
 * listed yet): unknown, so the caller keeps what it holds.
 */
export function hmClimateLimits(
  device: HmDevice | null,
  channel: string,
  step: number | null,
): HmClimateLimits | null {
  const point = device?.channels
    .find((c) => c.address === channel)
    ?.dataPoints.find((p) => p.parameter === SETPOINT_PARAMETER)
  if (point === undefined) return null
  const tempStep = step !== null && step > 0 ? step : null
  const off = finite(point.min)
  return {
    minTemp: off === null || tempStep === null ? null : off + tempStep,
    maxTemp: finite(point.max),
    tempStep,
  }
}

/** The slice carrying `limits`; the slice itself when they are unknown or already there. */
export function withHmClimateLimits(
  slice: ClimateControlStatus,
  limits: HmClimateLimits | null,
): ClimateControlStatus {
  if (limits === null) return slice
  const same =
    (slice.minTemp ?? null) === limits.minTemp &&
    (slice.maxTemp ?? null) === limits.maxTemp &&
    (slice.tempStep ?? null) === limits.tempStep
  return same ? slice : { ...slice, ...limits }
}
