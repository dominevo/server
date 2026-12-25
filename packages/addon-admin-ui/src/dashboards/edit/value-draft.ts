/** A computed value while it is being written, and what is stored of it. Pure. */
import {
  type ComputedInput,
  ComputedInputSchema,
  type ComputedOp,
  type ComputedThreshold,
  ComputedThresholdSchema,
  COMPUTED_VALUE_BOUNDS,
  convertUnit,
  canConvertUnit,
  tryConvertDelta,
} from '@dominevo/types'
import type { PickedValue } from '@dominevo/ui-library'
import { z } from 'zod'
import { type Config, START_RULE } from './auto-draft'

/** In the order they are offered. */
export const VALUE_OPS = [
  'sum',
  'mean',
  'median',
  'min',
  'max',
  'difference',
  'count',
  'formula',
] as const

export const START_VALUE: Config = { op: 'sum', inputs: [] }

export const opOf = (config: Config): ComputedOp | undefined =>
  VALUE_OPS.find((op) => op === config['op'])

const Readings = z.array(ComputedInputSchema)
export function readingsOf(config: Config): readonly ComputedInput[] {
  const read = Readings.safeParse(config['inputs'])
  return read.success ? read.data : []
}

const Thresholds = z.array(ComputedThresholdSchema)
export function thresholdsOf(config: Config): readonly ComputedThreshold[] {
  const read = Thresholds.safeParse(config['thresholds'])
  return read.success ? read.data : []
}

// ── Readings ────────────────────────────────────────────────────────────────

const LETTERS = [...'abcdefghijklmnopqrstuvwxyz']
/** What a formula calls them: a, b, … z, a1, b1, … */
const NAMES = [...LETTERS, ...LETTERS.map((letter) => `${letter}1`)].slice(
  0,
  COMPUTED_VALUE_BOUNDS.inputs,
)

const sameReading = (a: PickedValue, b: PickedValue): boolean =>
  a.deviceId === b.deviceId && a.cap === b.cap && a.path === b.path

/** A reading that has its device. */
type LiveReading = ComputedInput & { readonly deviceId: number }
const isLive = (one: ComputedInput): one is LiveReading => one.deviceId !== null

/** What a person can pick from: the readings whose device is there. */
export const liveReadings = (config: Config): readonly LiveReading[] =>
  readingsOf(config).filter(isLive)

/** How many readings lost their device. */
export const removedReadings = (config: Config): number =>
  readingsOf(config).filter((one) => !isLive(one)).length

export const withoutRemoved = (config: Config): Config => ({
  ...config,
  inputs: liveReadings(config),
})

/**
 * One that stays keeps its name: a formula may use it. One without its device stays whatever is
 * picked, until the person takes it out: a sum must not become a smaller one unnoticed.
 */
export function withReadings(config: Config, picked: readonly PickedValue[]): Config {
  const removed = readingsOf(config).filter((one) => !isLive(one))
  const old = liveReadings(config)
  const kept = old.filter((one) => picked.some((next) => sameReading(one, next)))
  const free = NAMES.filter((name) => ![...removed, ...kept].some((one) => one.name === name))
  const inputs: ComputedInput[] = [...removed]
  for (const { deviceId, cap, path } of picked) {
    if (cap === undefined || path === undefined) continue
    const same = kept.find((one) => sameReading(one, { deviceId, cap, path }))
    const name = same?.name ?? free.shift()
    if (name !== undefined) inputs.push({ name, deviceId, cap, path })
  }
  return { ...config, inputs }
}

// ── The calculation ─────────────────────────────────────────────────────────

/** What the numbers of a calculation measure: thresholds mean nothing in another one. */
const scaleOf = (op: unknown): string =>
  op === 'count' || op === 'formula' || op === 'difference' ? op : 'readings'

const sumOf = (inputs: readonly ComputedInput[]): string =>
  inputs.map(({ name }) => name).join(' + ')

/** The readings and the rule of the old one stay in the draft, in case the person comes back. */
export function withOp(config: Config, op: ComputedOp): Config {
  const next: Config = {
    ...config,
    op,
    ...(op === 'count' && config['rule'] === undefined && { rule: START_RULE }),
    // Something that works, to change from there.
    ...(op === 'formula' && config['expr'] === undefined && { expr: sumOf(readingsOf(config)) }),
  }
  if (scaleOf(op) === scaleOf(config['op'])) return next
  const { unit: _unit, decimals: _decimals, thresholds: _thresholds, ...others } = next
  return others
}

/** Only what its calculation uses, with the thresholds from the lowest. */
export function storedValueOf(config: Config): Config {
  const { inputs, rule, expr, thresholds: _old, ...others } = config
  const { op } = config
  const thresholds = thresholdsOf(config).toSorted((a, b) => a.from - b.from)
  return {
    ...others,
    ...(op === 'count' ? { rule } : { inputs }),
    ...(op === 'formula' && { expr }),
    ...(thresholds.length > 0 && { thresholds }),
  }
}

// ── Thresholds ──────────────────────────────────────────────────────────────

/** Twelve digits: 0.1 + 0.2 is 0.3 to who reads it. */
const tidy = (value: number): number => Number(value.toPrecision(12))

/** A threshold in another unit. One on a difference moves by the size of the step alone. */
export function deltaOrReading(op: unknown, value: number, from: string, to: string): number {
  if (from === to || !canConvertUnit(from, to)) return value
  return tidy(
    op === 'difference'
      ? (tryConvertDelta(value, from, to) ?? value)
      : convertUnit(value, from, to),
  )
}

/** Above the ones there are; the first, at what the value is now. In the unit shown. */
export function nextThreshold(shown: readonly number[], value: number | null): ComputedThreshold {
  return shown.length === 0
    ? { from: Math.round(value ?? 0), tone: 'warning' }
    : { from: Math.max(...shown) + 1, tone: 'danger' }
}
