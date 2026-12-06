/**
 * An input helper (planning#982): a device with no hardware behind it whose
 * VALUE the composer owns. A person or an automation writes it; it survives a
 * restart. The value never lives in the Composition (a write would re-apply the
 * block): it lives in the composer's per-device settings store, and the spec
 * only says what a legal value is.
 *
 * `toggle` is a `switch` on a Switch device with the BinaryHelper role. The
 * other variants are the `control` cap on a Control device with the matching
 * role, exactly as HA's `input_*` domains map.
 */
import { z } from 'zod'
import type { ControlStatus } from '../../capabilities/control.cap.js'
import type { SwitchStatus } from '../../capabilities/switch.cap.js'
import { DeviceRole, DeviceType } from '../../device/device-type.js'
import type { CompositionProblem } from '../composition-report.js'
import { problem } from '../plan-result.js'

export const INPUT_VARIANTS = ['toggle', 'number', 'select', 'text', 'datetime'] as const
export type InputVariant = (typeof INPUT_VARIANTS)[number]

export const DATETIME_MODES = ['date', 'time', 'datetime'] as const
export type DatetimeMode = (typeof DATETIME_MODES)[number]

export const MAX_INPUT_OPTIONS = 64
export const MAX_INPUT_TEXT_LENGTH = 255
export const MAX_INPUT_OPTION_LENGTH = 255

export type ToggleInputSpec = {
  readonly kind: 'input'
  readonly variant: 'toggle'
  readonly initial: boolean
}
export type NumberInputSpec = {
  readonly kind: 'input'
  readonly variant: 'number'
  readonly min: number
  readonly max: number
  readonly step: number
  readonly unit?: string
  /** Where a fresh helper starts. Absent: `min`. */
  readonly initial?: number
}
export type SelectInputSpec = {
  readonly kind: 'input'
  readonly variant: 'select'
  readonly options: readonly string[]
  readonly initial: string
}
export type TextInputSpec = {
  readonly kind: 'input'
  readonly variant: 'text'
  readonly maxLength?: number
  readonly initial?: string
}
export type DatetimeInputSpec = {
  readonly kind: 'input'
  readonly variant: 'datetime'
  readonly mode: DatetimeMode
  /** Where a fresh helper starts. Absent: the epoch of the mode. */
  readonly initial?: string
}
export type InputHelperSpec =
  | ToggleInputSpec
  | NumberInputSpec
  | SelectInputSpec
  | TextInputSpec
  | DatetimeInputSpec

/** What an input helper holds: a boolean (toggle), a number, or a string. */
export type InputValue = boolean | number | string

const toggleInputObject = z.object({
  kind: z.literal('input'),
  variant: z.literal('toggle'),
  initial: z.boolean(),
})
const numberInputObject = z.object({
  kind: z.literal('input'),
  variant: z.literal('number'),
  min: z.number().finite(),
  max: z.number().finite(),
  step: z.number().finite().positive(),
  unit: z.string().min(1).max(32).optional(),
  initial: z.number().finite().optional(),
})
const selectInputObject = z.object({
  kind: z.literal('input'),
  variant: z.literal('select'),
  options: z.array(z.string().min(1).max(MAX_INPUT_OPTION_LENGTH)).min(1).max(MAX_INPUT_OPTIONS),
  initial: z.string().min(1),
})
const textInputObject = z.object({
  kind: z.literal('input'),
  variant: z.literal('text'),
  maxLength: z.number().int().min(1).max(MAX_INPUT_TEXT_LENGTH).optional(),
  initial: z.string().optional(),
})
const datetimeInputObject = z.object({
  kind: z.literal('input'),
  variant: z.literal('datetime'),
  mode: z.enum(DATETIME_MODES),
  initial: z.string().min(1).optional(),
})

export const InputHelperSpecSchema = z.discriminatedUnion('variant', [
  toggleInputObject,
  numberInputObject,
  selectInputObject,
  textInputObject,
  datetimeInputObject,
])

export function isInputHelper(spec: { readonly kind: string }): spec is InputHelperSpec {
  return spec.kind === 'input'
}

// ── A write, refused by name ───────────────────────────────────────

export const INPUT_REFUSAL_CODES = [
  'wrong-kind',
  'out-of-range',
  'not-an-option',
  'too-long',
  'malformed-datetime',
] as const
export type InputRefusalCode = (typeof INPUT_REFUSAL_CODES)[number]

export interface InputRefusal {
  readonly code: InputRefusalCode
  readonly message: string
}

function refusal(code: InputRefusalCode, message: string): InputRefusal {
  return { code, message }
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/

function validDate(text: string): boolean {
  const match = DATE_RE.exec(text)
  if (match === null) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const at = new Date(Date.UTC(year, month - 1, day))
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day
}

function validTime(text: string): boolean {
  const match = TIME_RE.exec(text)
  if (match === null) return false
  const seconds = match[3] === undefined ? 0 : Number(match[3])
  return Number(match[1]) <= 23 && Number(match[2]) <= 59 && seconds <= 59
}

/** `date` `YYYY-MM-DD`, `time` `HH:MM[:SS]`, `datetime` `YYYY-MM-DDTHH:MM[:SS]`. */
export function isWellFormedDatetime(mode: DatetimeMode, text: string): boolean {
  if (mode === 'date') return validDate(text)
  if (mode === 'time') return validTime(text)
  const [date, time, ...rest] = text.split('T')
  return rest.length === 0 && time !== undefined && validDate(date ?? '') && validTime(time)
}

const DATETIME_EPOCH: Readonly<Record<DatetimeMode, string>> = {
  date: '1970-01-01',
  time: '00:00:00',
  datetime: '1970-01-01T00:00:00',
}

/**
 * Whether `value` is a legal value of `spec`, else the refusal that names why.
 * A refused write changes nothing; the composer never clamps or coerces.
 */
export function checkInputValue(spec: InputHelperSpec, value: InputValue): InputRefusal | null {
  switch (spec.variant) {
    case 'toggle':
      return typeof value === 'boolean'
        ? null
        : refusal('wrong-kind', 'a toggle takes on or off, not a number or text')
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return refusal('wrong-kind', 'a number input takes a finite number')
      }
      return value < spec.min || value > spec.max
        ? refusal('out-of-range', `${value} is outside ${spec.min}..${spec.max}`)
        : null
    case 'select':
      if (typeof value !== 'string')
        return refusal('wrong-kind', 'a select takes one of its options')
      return spec.options.includes(value)
        ? null
        : refusal('not-an-option', `\`${value}\` is not one of ${spec.options.join(', ')}`)
    case 'text': {
      if (typeof value !== 'string') return refusal('wrong-kind', 'a text input takes text')
      const limit = spec.maxLength ?? MAX_INPUT_TEXT_LENGTH
      return value.length > limit
        ? refusal('too-long', `${value.length} characters exceed the ${limit} allowed`)
        : null
    }
    case 'datetime':
      if (typeof value !== 'string') return refusal('wrong-kind', 'a date input takes text')
      return isWellFormedDatetime(spec.mode, value)
        ? null
        : refusal('malformed-datetime', `\`${value}\` is not a valid ${spec.mode}`)
  }
}

/** The value a fresh helper starts with: its `initial`, else the variant's floor. */
export function initialInputValue(spec: InputHelperSpec): InputValue {
  switch (spec.variant) {
    case 'toggle':
      return spec.initial
    case 'number':
      return spec.initial ?? spec.min
    case 'select':
      return spec.initial
    case 'text':
      return spec.initial ?? ''
    case 'datetime':
      return spec.initial ?? DATETIME_EPOCH[spec.mode]
  }
}

/** Problems that make a spec itself unsaveable: an inverted range, an initial outside it. */
export function inputSpecProblems(spec: InputHelperSpec): readonly CompositionProblem[] {
  const at = 'helper'
  if (spec.variant === 'number' && spec.min >= spec.max) {
    return [
      problem('helper-mismatch', `${at}.max`, `max ${spec.max} must be above min ${spec.min}`),
    ]
  }
  if (spec.variant === 'select') {
    const distinct = new Set(spec.options)
    if (distinct.size !== spec.options.length) {
      return [problem('helper-mismatch', `${at}.options`, 'the options must be distinct')]
    }
  }
  const start = initialInputValue(spec)
  const refused = checkInputValue(spec, start)
  if (refused === null) return []
  return [
    problem('helper-mismatch', `${at}.initial`, `the initial value is invalid: ${refused.message}`),
  ]
}

// ── The device an input helper is ──────────────────────────────────

export interface InputDeviceShape {
  readonly type: DeviceType
  readonly role: DeviceRole
  readonly cap: 'switch' | 'control'
}

export function inputDeviceShape(spec: InputHelperSpec): InputDeviceShape {
  switch (spec.variant) {
    case 'toggle':
      return {
        type: DeviceType.Switch,
        role: DeviceRole.BinaryHelper,
        cap: 'switch',
      }
    case 'number':
      return {
        type: DeviceType.Control,
        role: DeviceRole.NumericControl,
        cap: 'control',
      }
    case 'select':
      return {
        type: DeviceType.Control,
        role: DeviceRole.SelectControl,
        cap: 'control',
      }
    case 'text':
      return {
        type: DeviceType.Control,
        role: DeviceRole.TextControl,
        cap: 'control',
      }
    case 'datetime':
      return {
        type: DeviceType.Control,
        role: DeviceRole.DateTimeControl,
        cap: 'control',
      }
  }
}

/** The compiled body: one feature on the helper's cap, with no source and no field. */
export function inputDraft(spec: InputHelperSpec): unknown {
  const shape = inputDeviceShape(spec)
  return {
    target: { kind: 'new', type: shape.type, role: shape.role },
    helper: spec,
    features: [{ kind: 'fields', cap: shape.cap, fields: {} }],
  }
}

/** The slice a held value stands for. `lastChangedAt` is the clock of the write. */
export function inputSlice(
  spec: InputHelperSpec,
  value: InputValue,
  now: number,
): SwitchStatus | ControlStatus {
  switch (spec.variant) {
    case 'toggle':
      return { on: value === true, lastChangedAt: now }
    case 'number':
      return {
        kind: 'numeric',
        value: typeof value === 'number' ? value : spec.min,
        options: [],
        lastChangedAt: now,
        min: spec.min,
        max: spec.max,
        step: spec.step,
      }
    case 'select':
      return {
        kind: 'select',
        value: typeof value === 'string' ? value : spec.initial,
        options: [...spec.options],
        lastChangedAt: now,
      }
    case 'text':
      return {
        kind: 'text',
        value: typeof value === 'string' ? value : '',
        options: [],
        lastChangedAt: now,
      }
    case 'datetime':
      return {
        kind: 'datetime',
        value: typeof value === 'string' ? value : DATETIME_EPOCH[spec.mode],
        options: [],
        lastChangedAt: now,
      }
  }
}

/** A stored value read back: kept only when it is still legal for the spec (a spec edit may have narrowed it). */
export function storedInputValue(spec: InputHelperSpec, stored: unknown): InputValue | null {
  if (typeof stored !== 'boolean' && typeof stored !== 'number' && typeof stored !== 'string') {
    return null
  }
  return checkInputValue(spec, stored) === null ? stored : null
}

/** The select value one step from `current`, wrapping when `cycle`; null when it cannot move. */
export function selectStep(
  spec: SelectInputSpec,
  current: string,
  direction: 'next' | 'previous',
  cycle: boolean,
): string | null {
  const at = spec.options.indexOf(current)
  const last = spec.options.length - 1
  const to = direction === 'next' ? at + 1 : at - 1
  if (at < 0) return direction === 'next' ? (spec.options[0] ?? null) : (spec.options[last] ?? null)
  if (to < 0) return cycle ? (spec.options[last] ?? null) : null
  if (to > last) return cycle ? (spec.options[0] ?? null) : null
  return spec.options[to] ?? null
}
