/**
 * What a climate-control slice means for a hero (D1023): one pure derivation,
 * so the contribution only maps it to model parts. Nothing here guesses: a
 * slice that did not answer is `null`, a missing bound is a missing bound.
 */
import type { ClimateControlStatus, HvacMode } from '../../capabilities/climate-control.cap.js'
import type { HeroSceneMode } from './hero-scene.js'
import { type HeroPhrase, heroNumber, heroPhrase, heroValue } from './hero-draft.js'

export interface ClimateSetpointRange {
  readonly min: number
  readonly max: number
  readonly step: number
}

export interface ClimateView {
  readonly mode: HvacMode
  readonly isOff: boolean
  readonly modeLabel: HeroPhrase
  readonly target: number | null
  readonly measured: number | null
  /** The dual setpoint of a range mode (`heat_cool`); both ends or neither. */
  readonly targetRange: { readonly low: number; readonly high: number } | null
  readonly targetHumidity: number | null
  readonly humidity: number | null
  /** The bounds the device reported; `null` when it did not (the stepper is then not offered). */
  readonly range: ClimateSetpointRange | null
  readonly availableModes: readonly HvacMode[]
  readonly sceneMode: HeroSceneMode | null
  /** The setpoint inside its range, 0..1; `null` without a setpoint or a range. */
  readonly level: number | null
  /** The mode that "turn on" selects; `null` when the device lists none. */
  readonly onMode: HvacMode | null
}

const MODE_LABEL: Readonly<Record<HvacMode, HeroPhrase>> = {
  off: heroPhrase('climateView.modeLabel.off', 'Off'),
  heat: heroPhrase('climateView.modeLabel.heat', 'Heating'),
  cool: heroPhrase('climateView.modeLabel.cool', 'Cooling'),
  auto: heroPhrase('climateView.modeLabel.auto', 'Auto'),
  heat_cool: heroPhrase('climateView.modeLabel.heatCool', 'Heat/Cool'),
  fan_only: heroPhrase('climateView.modeLabel.fanOnly', 'Fan only'),
  dry: heroPhrase('climateView.modeLabel.dry', 'Drying'),
}

const SCENE_MODE: Readonly<Record<HvacMode, HeroSceneMode | null>> = {
  off: null,
  heat: 'heat',
  cool: 'cool',
  auto: 'auto',
  heat_cool: 'auto',
  fan_only: 'fan',
  dry: 'dry',
}

/** The scene mode of a thermostat's mode word; `null` for off and for a word that is no mode. */
export function climateSceneModeOf(word: string): HeroSceneMode | null {
  const modes: Readonly<Record<string, HeroSceneMode | null>> = SCENE_MODE
  return modes[word] ?? null
}

/** Without a remembered mode, "turn on" picks the first of these the device accepts. */
const ON_MODE_PREFERENCE: readonly HvacMode[] = ['auto', 'heat_cool', 'heat', 'cool']

const FAN_LABEL: Readonly<Record<string, HeroPhrase>> = {
  auto: heroPhrase('climateView.fanLabel.auto', 'Auto'),
  quiet: heroPhrase('climateView.fanLabel.quiet', 'Quiet'),
  low: heroPhrase('climateView.fanLabel.low', 'Low'),
  medium: heroPhrase('climateView.fanLabel.medium', 'Medium'),
  high: heroPhrase('climateView.fanLabel.high', 'High'),
  turbo: heroPhrase('climateView.fanLabel.turbo', 'Turbo'),
  off: heroPhrase('climateView.fanLabel.off', 'Off'),
}

/** A readable label for a fan speed name; an unknown one is shown as the device reported it. */
export function fanLabelOf(fan: string): HeroPhrase {
  return FAN_LABEL[fan] ?? heroValue(fan)
}

/** Short labels for a segmented control: one word each, so the segments stay on a line. */
const MODE_SEGMENT_LABEL: Readonly<Record<HvacMode, HeroPhrase>> = {
  off: heroPhrase('climateView.modeSegmentLabel.off', 'Off'),
  heat: heroPhrase('climateView.modeSegmentLabel.heat', 'Heat'),
  cool: heroPhrase('climateView.modeSegmentLabel.cool', 'Cool'),
  auto: heroPhrase('climateView.modeSegmentLabel.auto', 'Auto'),
  heat_cool: heroPhrase('climateView.modeSegmentLabel.heatCool', 'Heat/Cool'),
  fan_only: heroPhrase('climateView.modeSegmentLabel.fanOnly', 'Fan'),
  dry: heroPhrase('climateView.modeSegmentLabel.dry', 'Dry'),
}

/** The segment label of every available HVAC mode, keyed by the mode value. */
export function modeLabelsOf(modes: readonly HvacMode[]): Record<string, HeroPhrase> {
  return Object.fromEntries(modes.map((m) => [m, MODE_SEGMENT_LABEL[m]]))
}

export function modeLabelOf(mode: HvacMode): HeroPhrase {
  return MODE_LABEL[mode]
}

/** 22 -> "22", 22.3 -> "22.3": a trailing zero is noise on a thermostat. */
export function formatDegrees(value: number): HeroPhrase {
  return heroNumber(value, 1, '°')
}

/** The mode every mode-powered device reads as off (`power.offValue` of its cap). */
const OFF_MODE = 'off'

/**
 * The mode "turn on" RETURNS to: the last running mode the device recorded, while the device
 * still accepts it. `null` when none was recorded or it is no longer offered: the caller then
 * falls back on its fixed order (`climateOnModeOf`, `waterHeaterOnModeOf`).
 */
export function recordedOnMode<M extends string>(
  available: readonly M[],
  last: M | undefined,
): M | null {
  if (last === undefined || last === OFF_MODE) return null
  return available.includes(last) ? last : null
}

/**
 * The mode a thermostat's "turn on" starts: the mode it last ran when it still accepts it, else
 * the fixed order; `null` only when it has no running mode at all. The ONE rule of the hero's
 * power button and of a camera's quick control (planning#1524). The derived power switch
 * (`power-switch.ts`) deliberately differs: it restores the recorded mode or refuses.
 */
export function climateOnModeOf(
  available: readonly HvacMode[],
  last: HvacMode | undefined,
): HvacMode | null {
  const candidates: HvacMode[] = available.filter((m) => m !== 'off')
  const recorded = recordedOnMode(candidates, last)
  if (recorded !== null) return recorded
  for (const preferred of ON_MODE_PREFERENCE) {
    if (candidates.includes(preferred)) return preferred
  }
  return candidates[0] ?? null
}

export function deriveClimateView(slice: ClimateControlStatus): ClimateView {
  const range = rangeFrom(slice.minTemp, slice.maxTemp, slice.tempStep)
  const level = levelWithin(slice.target, range)
  return {
    mode: slice.mode,
    isOff: slice.mode === 'off',
    modeLabel: MODE_LABEL[slice.mode],
    target: slice.target,
    measured: slice.currentTemp,
    targetRange:
      slice.targetLow !== null && slice.targetHigh !== null
        ? { low: slice.targetLow, high: slice.targetHigh }
        : null,
    targetHumidity: slice.targetHumidity,
    humidity: slice.currentHumidity,
    range,
    availableModes: slice.availableModes,
    sceneMode: SCENE_MODE[slice.mode],
    level,
    onMode: climateOnModeOf(slice.availableModes, slice.lastActiveMode),
  }
}

/**
 * What a climate device is doing, for its tile: its own report when it gives one, else the mode
 * it runs (a heating mode is heating, a cooling mode is cooling, anything else is idle).
 */
export function climateTileStateOf(slice: ClimateControlStatus): string {
  if (slice.mode === 'off') return 'off'
  switch (slice.action) {
    case 'heating':
      return 'heat'
    case 'cooling':
      return 'cool'
    case 'drying':
    case 'fan':
    case 'idle':
    case 'off':
      return 'idle'
    default:
      return slice.mode === 'heat' ? 'heat' : slice.mode === 'cool' ? 'cool' : 'idle'
  }
}

/** "22° (22.3°)": the setpoint and, in brackets, what is measured. The mode is the headline, not repeated here. */
export function thermalStatusText(
  target: number | HeroPhrase | null,
  measured: number | null,
): HeroPhrase | null {
  const goal = typeof target === 'number' ? formatDegrees(target) : target
  const now = measured === null ? null : formatDegrees(measured)
  if (goal === null || now === null) return goal ?? now
  return heroPhrase('climateView.goalAndMeasured', '{goal} ({now})', { goal, now })
}

/** The one mode in which a device holds a band (two setpoints) and no single target. */
export function isRangeMode(mode: HvacMode): boolean {
  return mode === 'heat_cool'
}

/** What a device aims for: one setpoint OR a band, never both (planning#1524). */
export interface ThermalTargets {
  readonly target: number | null
  readonly targetRange: { readonly low: number; readonly high: number } | null
}

/**
 * The goal the device is HOLDING now. A provider may keep the last band after it left the range
 * mode, or the last single setpoint while in it: the mode decides which one is live. The band
 * counts only in a range mode that reports both ends; in every other case the goal is the single
 * setpoint (or nothing), and a stale band is not shown.
 */
export function climateTargets(view: ClimateView): ThermalTargets {
  return isRangeMode(view.mode) && view.targetRange !== null
    ? { target: null, targetRange: view.targetRange }
    : { target: view.target, targetRange: null }
}

/** What the device aims for: the setpoint, else the two ends of a range mode, else nothing. */
export function thermalGoal(
  target: number | null,
  range: { readonly low: number; readonly high: number } | null,
): number | HeroPhrase | null {
  if (target !== null) return target
  if (range === null) return null
  return heroPhrase('climateView.range', '{low}–{high}', {
    low: heroNumber(range.low, 1),
    high: formatDegrees(range.high),
  })
}

export function climateStatusText(view: ClimateView): HeroPhrase | null {
  const goal = climateTargets(view)
  return thermalStatusText(thermalGoal(goal.target, goal.targetRange), view.measured)
}

/** The setpoint inside its range, 0..1. */
export function levelWithin(
  value: number | null,
  range: ClimateSetpointRange | null,
): number | null {
  if (value === null || range === null) return null
  return Math.min(1, Math.max(0, (value - range.min) / (range.max - range.min)))
}

export function rangeFrom(
  min: number | null | undefined,
  max: number | null | undefined,
  step: number | null | undefined,
): ClimateSetpointRange | null {
  if (min === null || min === undefined) return null
  if (max === null || max === undefined || max <= min) return null
  return { min, max, step: step ?? 1 }
}
