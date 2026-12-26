import type { ClimateAction } from '@dominevo/types'
import type { ClimateAmbientActivity } from '../../illustrations/AmbientFx'
import type { ClimateRole } from '../../illustrations/ClimateRoleGlyph'
import type { MenuOption } from '../../parts/MenuButton'
import type { CardCommon, CardCommonActions, CardTone } from '../../shell/model'

/** What a climate device is doing: the ambient layer's activity. */
export type ClimateActivity = ClimateAmbientActivity

export interface ClimateChoice {
  readonly value: string | null
  readonly options: readonly MenuOption[]
}

export interface ClimateTarget {
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
  /** What the setpoint is called under its number: "target", or the preset it belongs to. */
  readonly label: string | null
}

/** A low and a high setpoint held at once (heat below, cool above). */
export interface ClimateRange {
  readonly low: number
  readonly high: number
  readonly min: number
  readonly max: number
  readonly step: number
  /** False when the device reports the band but offers no way to set it. */
  readonly editable: boolean
}

/** A radiator valve; `position` is null when it has not reported yet. */
export interface ClimateValve {
  readonly position: number | null
}

/** Every optional block is null when the device does not declare it. */
export interface ClimateCardModel {
  readonly common: CardCommon
  readonly role: ClimateRole
  readonly on: boolean
  /** False when nothing turns the device on or off (a valve that only reports). */
  readonly canPower: boolean
  readonly activity: ClimateActivity
  /** The colour of the card: the mode's, as on the device's tile (D1275). Never chosen here. */
  readonly tone: CardTone
  /** The device's tile is solid in `tone` (D1275). Always true in an automatic mode, working or not. */
  readonly lit: boolean
  /** `ring` = a mode that moves towards no temperature (dry, fan-only): a thin line, no stretch. */
  readonly dial: 'stretch' | 'ring'
  /** What the device reports it is doing; null = it does not say (no activity label). */
  readonly action: ClimateAction | null
  /** After the state word: "for 40 min", or the mode when the state is assumed. */
  readonly since: string | null
  /** Room temperature; null when the device does not measure it. */
  readonly current: number | null
  /** Flow temperature of a heat-pump circuit, shown in place of the room's. */
  readonly flow: number | null
  readonly humidity: number | null
  readonly target: ClimateTarget | null
  /** Takes the dial in place of `target` when the device holds a band. */
  readonly range: ClimateRange | null
  readonly valve: ClimateValve | null
  readonly mode: ClimateChoice | null
  readonly fan: ClimateChoice | null
  readonly swing: boolean | null
  readonly swingHorizontal: boolean | null
  readonly preset: ClimateChoice | null
  readonly heatCool: ClimateChoice | null
  /** Bound, but the device reports no state: turn on and turn off are both offered, nothing is drawn as off. */
  readonly unknown?: boolean
}

export interface ClimateCardActions extends CardCommonActions {
  readonly onPower: (on: boolean) => void
  readonly onTarget: (value: number) => void
  readonly onMode: (id: string) => void
  readonly onFan: (id: string) => void
  readonly onRange: (low: number, high: number) => void
  readonly onSwing: (on: boolean) => void
  readonly onSwingHorizontal: (on: boolean) => void
  readonly onPreset: (id: string) => void
  readonly onHeatCool: (id: string) => void
}

/** The fan button walks its options in order and wraps. */
export function nextChoice(choice: ClimateChoice): string | null {
  if (choice.options.length === 0) return null
  const at = choice.options.findIndex((o) => o.id === choice.value)
  return choice.options[(at + 1) % choice.options.length]?.id ?? null
}

/**
 * What the device is doing, from the action it reports. The gap between the
 * target and the room is never read: a device that does not say is `unknown`.
 */
export function climateActivityOf(input: {
  readonly on: boolean
  readonly action: ClimateAction | null
}): ClimateActivity {
  if (!input.on) return 'off'
  switch (input.action) {
    case 'heating':
      return 'heat'
    case 'cooling':
      return 'cool'
    case 'idle':
      return 'idle'
    case 'off':
      return 'off'
    default:
      return 'unknown'
  }
}

/**
 * The device moves towards its target, or does not say (then it counts as working, as on its tile).
 * An automatic mode follows what it is doing, although its tile is always lit.
 */
export function climateWorks(model: Pick<ClimateCardModel, 'action' | 'lit' | 'dial'>): boolean {
  if (!model.lit || model.dial === 'ring') return model.lit
  return model.action === null || model.action === 'heating' || model.action === 'cooling'
}

/** The dial's extras: the hollow marker at the room and the stretch from there to the target. */
export interface ClimateGauge {
  /** Null without a room reading. */
  readonly marker: number | null
  /** The only coloured part of the dial: filled while the device works, an outline while it waits. */
  readonly band: { readonly from: number; readonly to: number; readonly waits: boolean } | null
}

/** Null when there is no single-setpoint dial. */
export function climateGauge(
  model: Pick<
    ClimateCardModel,
    'action' | 'activity' | 'current' | 'dial' | 'lit' | 'target' | 'tone' | 'range'
  >,
): ClimateGauge | null {
  const { current, target } = model
  if (target === null || model.range !== null) return null
  /** A device held by an open window goes nowhere, and one that is off has no colour. */
  const still = model.tone === 'muted' || model.dial === 'ring' || model.activity === 'window'
  return {
    marker: current,
    band:
      still || current === null || current === target.value
        ? null
        : { from: current, to: target.value, waits: !climateWorks(model) },
  }
}
