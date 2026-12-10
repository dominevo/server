/**
 * The kernel defaults for the relative actions of a device cap (D1149):
 * `brightness.stepBrightness` and `fan-control.toggleOscillating`.
 *
 * Same site and shape as `switch.toggle` (`switch-toggle.ts`): a native
 * provider that did not write the method gets this body once, at
 * `registerNativeCap`, never a copy per addon. Each reads the owner's own
 * slice, computes the ABSOLUTE value and calls the provider's absolute setter.
 * A missing slice, or a field that is not the expected type (`null` is "never
 * reported"), is unknown: the call refuses with a typed reason and logs the
 * device. It never guesses (D393).
 */
import type { IScopedLogger } from '@dominevo/types'

/** Why a relative action will not act: the state it is relative to is unknown. */
export type RelativeActionRefusal = 'no-slice' | 'stale'

const REFUSAL_TEXT: Readonly<Record<RelativeActionRefusal, string>> = {
  'no-slice': 'the device has no state slice',
  stale: 'the device state is unknown',
}

export class RelativeActionRefusedError extends Error {
  readonly reason: RelativeActionRefusal
  readonly deviceId: number

  constructor(method: string, reason: RelativeActionRefusal, deviceId: number) {
    super(`device ${deviceId}: ${method} refused, ${REFUSAL_TEXT[reason]}`)
    this.name = 'RelativeActionRefusedError'
    this.reason = reason
    this.deviceId = deviceId
  }
}

/** What a default needs from the device it was registered on: its own cap's slice. */
export interface RelativeActionRead {
  readonly deviceId: number
  readSlice(): unknown
  readonly logger: Pick<IScopedLogger, 'warn' | 'info'>
}

type FieldRead<T> =
  | { readonly known: true; readonly value: T }
  | { readonly known: false; readonly reason: RelativeActionRefusal }

function readField<T>(
  slice: unknown,
  field: string,
  accepts: (value: unknown) => value is T,
): FieldRead<T> {
  if (slice === undefined || slice === null) return { known: false, reason: 'no-slice' }
  if (typeof slice !== 'object' || Array.isArray(slice)) return { known: false, reason: 'stale' }
  const value: unknown = Reflect.get(slice, field)
  if (!accepts(value)) return { known: false, reason: 'stale' }
  return { known: true, value }
}

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

interface Setter<I> {
  (input: I): Promise<unknown>
}

function setterOf<I>(provider: object, name: string): Setter<I> | undefined {
  const fn: unknown = Reflect.get(provider, name)
  if (typeof fn !== 'function') return undefined
  return (input) => fn.call(provider, input)
}

function refuse(
  read: RelativeActionRead,
  method: string,
  deviceId: number,
  reason: RelativeActionRefusal,
): never {
  read.logger.warn(`${method} refused: ${REFUSAL_TEXT[reason]}`, {
    tags: { deviceId },
    meta: { reason },
  })
  throw new RelativeActionRefusedError(method, reason, deviceId)
}

/** The device a call targets: the one named, else the one the provider serves. */
function targetOf(
  input: { readonly deviceId?: number } | undefined,
  read: RelativeActionRead,
): number {
  return typeof input?.deviceId === 'number' ? input.deviceId : read.deviceId
}

/** A slice is only read for the device this provider serves; any other id is unknown. */
function sliceFor(deviceId: number, read: RelativeActionRead): unknown {
  return deviceId === read.deviceId ? read.readSlice() : undefined
}

export interface StepBrightnessInput {
  readonly deviceId?: number
  readonly delta: number
}

export interface ToggleOscillatingInput {
  readonly deviceId?: number
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value))
}

function withStepBrightness<P extends object>(provider: P, read: RelativeActionRead): P {
  if (typeof Reflect.get(provider, 'stepBrightness') === 'function') return provider
  const setBrightness = setterOf<{ deviceId: number; level: number }>(provider, 'setBrightness')
  if (setBrightness === undefined) {
    read.logger.info('stepBrightness is not offered: the provider has no setBrightness', {
      tags: { deviceId: read.deviceId },
    })
    return provider
  }
  const stepBrightness = async (input: StepBrightnessInput): Promise<void> => {
    const deviceId = targetOf(input, read)
    const level = readField(sliceFor(deviceId, read), 'level', isFiniteNumber)
    if (!level.known) refuse(read, 'stepBrightness', deviceId, level.reason)
    await setBrightness({ deviceId, level: clampPercent(level.value + input.delta) })
  }
  return { ...provider, stepBrightness }
}

function withToggleOscillating<P extends object>(provider: P, read: RelativeActionRead): P {
  if (typeof Reflect.get(provider, 'toggleOscillating') === 'function') return provider
  const setOscillating = setterOf<{ deviceId: number; oscillating: boolean }>(
    provider,
    'setOscillating',
  )
  if (setOscillating === undefined) {
    // Registration runs once per (cap, device): a provider that cannot be set offers no toggle.
    read.logger.info('toggleOscillating is not offered: the provider has no setOscillating', {
      tags: { deviceId: read.deviceId },
    })
    return provider
  }
  const toggleOscillating = async (input: ToggleOscillatingInput | undefined): Promise<void> => {
    const deviceId = targetOf(input, read)
    const state = readField(sliceFor(deviceId, read), 'oscillating', isBoolean)
    if (!state.known) refuse(read, 'toggleOscillating', deviceId, state.reason)
    await setOscillating({ deviceId, oscillating: !state.value })
  }
  return { ...provider, toggleOscillating }
}

/**
 * `provider`, plus the relative actions of `capName` it did not write.
 * Any other cap is returned as the same object.
 */
export function withDefaultRelativeActions<P extends object>(
  capName: string,
  provider: P,
  read: RelativeActionRead,
): P {
  if (capName === 'brightness') return withStepBrightness(provider, read)
  if (capName === 'fan-control') return withToggleOscillating(provider, read)
  return provider
}
