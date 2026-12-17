/**
 * The pure edits of a `wait-until` step and of a `wait` step: a duration is
 * stored in seconds and edited one field per unit (`DurationInput`).
 */
import {
  type AutomationAction,
  type AutomationWaitUntilStep,
  WAIT_UNITS,
  WAIT_MAX_SECONDS,
  WAIT_UNTIL_TIMEOUT_MAX_S,
  type WaitUnit,
  waitUnitSeconds,
} from '@dominevo/types'

/** Whole seconds inside the bounds the schema enforces; a value that is not a number is the minimum. */
export function clampTimeout(seconds: number): number {
  const whole = Math.round(seconds)
  if (!Number.isFinite(whole)) return 1
  return Math.min(Math.max(whole, 1), WAIT_UNTIL_TIMEOUT_MAX_S)
}

export function newWaitUntil(): AutomationWaitUntilStep {
  return {
    kind: 'wait-until',
    when: { kind: 'all', children: [] },
    timeoutS: 600,
    onTimeout: 'continue',
  }
}

/**
 * A plain `wait` step: its seconds may be zero and may carry a fraction, kept
 * to the millisecond. Inside the bounds the schema enforces (0 up to the
 * longest wait); a value that is not a number is 0.
 */
export function clampWait(seconds: number): number {
  const ms = Math.round(seconds * 1000)
  if (!Number.isFinite(ms)) return 0
  return Math.min(Math.max(ms / 1000, 0), WAIT_MAX_SECONDS)
}

/** A wait's amount inside what its unit allows (0 up to the longest wait, counted in `unit`). */
export function clampWaitAmount(amount: number, unit: WaitUnit | undefined): number {
  const ms = Math.round(amount * 1000)
  if (!Number.isFinite(ms)) return 0
  return Math.min(Math.max(ms / 1000, 0), WAIT_MAX_SECONDS / waitUnitSeconds(unit))
}

type WaitStep = Extract<AutomationAction, { kind: 'wait' }>

/** The wait with its unit set; seconds is the default and drops the key. A literal amount is kept inside the new unit's ceiling. */
export function withWaitUnit(step: WaitStep, text: string): WaitStep {
  const unit = WAIT_UNITS.find((u) => u === text) ?? 'seconds'
  const { unit: _old, ...rest } = step
  const seconds =
    typeof step.seconds === 'number' ? clampWaitAmount(step.seconds, unit) : step.seconds
  return unit === 'seconds' ? { ...rest, seconds } : { ...rest, seconds, unit }
}
