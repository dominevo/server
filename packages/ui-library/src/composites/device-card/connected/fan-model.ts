/**
 * A real fan's slices as the fan card draws them: the `fan-control` slice
 * (speed, presets, direction, oscillation or its axes) and the saved presets
 * of `fan-presets`, in one menu.
 */
import {
  DeviceFeature,
  type FanControlStatus,
  type HeroOscillationAxis,
  type FanPreset,
  type FanPresetApplyResult,
} from '@dominevo/types'
import type { MenuOption } from '../parts/MenuButton'
import type { FanCardModel } from '../scenes/fan/model'

/** A menu id says which list it came from: the device's own, or a saved one. */
const DEVICE_PRESET = 'device:'
const SAVED_PRESET = 'saved:'

export type FanPresetChoice =
  | { readonly kind: 'device'; readonly preset: string }
  | { readonly kind: 'saved'; readonly presetId: string }

export function fanPresetChoice(id: string): FanPresetChoice | null {
  if (id.startsWith(DEVICE_PRESET))
    return { kind: 'device', preset: id.slice(DEVICE_PRESET.length) }
  if (id.startsWith(SAVED_PRESET)) return { kind: 'saved', presetId: id.slice(SAVED_PRESET.length) }
  return null
}

/** The axes of the hub's hero model, by name; `null` when the hub lists none (offline, gated, or a fan without axes). */
export function fanAxesOf(
  oscillation: readonly HeroOscillationAxis[] | undefined,
): FanCardModel['axes'] {
  const horizontal = oscillation?.find((a) => a.axis === 'horizontal') ?? null
  const vertical = oscillation?.find((a) => a.axis === 'vertical') ?? null
  return horizontal === null && vertical === null ? null : { horizontal, vertical }
}

/** True when the fan reports an axis: its oscillation then comes from the hub's model, not from the single switch. */
function reportsAxes(fan: FanControlStatus): boolean {
  const axes = fan.oscillationAxes
  return [axes?.horizontal, axes?.vertical].some(
    (a) => a != null && (a.oscillating !== null || a.angle !== null || a.sweepFrom !== null),
  )
}

export interface FanSliceInput {
  readonly fan: FanControlStatus | null | undefined
  readonly saved: readonly FanPreset[]
  readonly commands: {
    readonly speed: boolean
    readonly preset: boolean
    readonly direction: boolean
    readonly oscillating: boolean
    readonly axis: boolean
  }
  /**
   * What the device declares (`DeviceFeature`). Before the fan-control slice
   * answers, a declared speed or direction is drawn as a pending control —
   * present, value unknown — rather than missing.
   */
  readonly features?: readonly string[]
  /**
   * The oscillation axes of the hub's hero model (`HeroModel.oscillation`): chips, steps and
   * limits are the hub's, the card only draws them. Undefined = not answered, or none.
   */
  readonly oscillation?: readonly HeroOscillationAxis[]
  /**
   * Where the hub's hero-model read stands: `loading` before its first answer
   * (the default), `settled` once it answered or failed.
   */
  readonly oscillationRead?: 'loading' | 'settled'
}

export type FanSliceModel = Pick<
  FanCardModel,
  'speed' | 'speedStep' | 'presets' | 'preset' | 'direction' | 'oscillating' | 'axes' | 'pending'
> & {
  /** The fan reports axes, the hub read settled without any, and the device has no single switch: nothing to draw. */
  readonly oscillationMissing: boolean
}

/** What the fan card draws from the slices; a field the device cannot command is not drawn. */
export function fanSliceModel({
  fan,
  saved,
  commands,
  features = [],
  oscillation,
  oscillationRead = 'loading',
}: FanSliceInput): FanSliceModel {
  if (fan === null || fan === undefined) return pendingFanModel(saved, commands, features)
  const devicePresets: readonly MenuOption[] = commands.preset
    ? fan.availablePresets.map((p) => ({ id: `${DEVICE_PRESET}${p}`, label: p, glyph: 'fanOnly' }))
    : []
  const axes = commands.axis ? fanAxesOf(oscillation) : null
  // A fan with axes waits for the hub's model instead of flashing its single switch first;
  // once that read settled without axes (failed, no model, empty) the single switch stands in.
  const lacksAxes = commands.axis && axes === null && reportsAxes(fan)
  const waitsForAxes = lacksAxes && oscillationRead === 'loading'
  return {
    speed: commands.speed ? fan.speed : null,
    speedStep: fan.percentageStep ?? 1,
    presets: [...devicePresets, ...savedOptions(saved)],
    preset: fan.preset === '' ? null : `${DEVICE_PRESET}${fan.preset}`,
    direction: commands.direction ? fan.direction : null,
    oscillating: commands.oscillating && axes === null && !waitsForAxes ? fan.oscillating : null,
    axes,
    pending: false,
    oscillationMissing: lacksAxes && !waitsForAxes && !commands.oscillating,
  }
}

const savedOptions = (saved: readonly FanPreset[]): readonly MenuOption[] =>
  saved.map((p) => ({ id: `${SAVED_PRESET}${p.id}`, label: p.name, glyph: 'fanOnly' }))

/**
 * The fan before its fan-control slice answers: the controls the device
 * declares are drawn, their values unknown (`pending`), never a made-up reading.
 */
function pendingFanModel(
  saved: readonly FanPreset[],
  commands: FanSliceInput['commands'],
  features: readonly string[],
): FanSliceModel {
  const speed = commands.speed && features.includes(DeviceFeature.FanSpeed)
  const direction = commands.direction && features.includes(DeviceFeature.FanDirection)
  return {
    speed: speed ? 0 : null,
    speedStep: 1,
    presets: savedOptions(saved),
    preset: null,
    direction: direction ? 'forward' : null,
    oscillating: null,
    axes: null,
    pending: true,
    oscillationMissing: false,
  }
}

/**
 * Why a saved preset did not fully apply, naming each field that did not
 * (D1034); null when everything applied.
 */
export function fanPresetFailure(result: FanPresetApplyResult): string | null {
  if (result.status === 'applied') return null
  const failed = result.fields
    .filter((f) => f.outcome !== 'applied')
    .map((f) =>
      f.message === undefined ? `${f.field} (${f.outcome})` : `${f.field}: ${f.message}`,
    )
  return failed.length === 0 ? result.status : failed.join(', ')
}
