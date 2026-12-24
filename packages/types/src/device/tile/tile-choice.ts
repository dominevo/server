/**
 * What the operator chose for a device's tile (planning#1420): the value it leads with, the control
 * it leads with, and the other controls. The choice belongs to the DEVICE, not to a widget: every
 * surface that draws the device (tile, device design, hero, widget, Watch) follows it, because they
 * all derive from the one projection (`projectDeviceTile`) that applies it.
 *
 * Absent = automatic, per field. A key the device no longer has falls back to automatic at render;
 * the stored choice is never deleted by a read.
 */
import { z } from 'zod'
import { heroPhrase } from '../hero/hero-draft.js'
import type { Phrase } from '../../i18n/phrase.js'
import {
  TILE_SECONDARY_MAX,
  TileChoiceSchema,
  tileChoiceKeyField,
  type TileChoice,
} from './tile-choice-shape.js'
import { TileTextSchema, type TileText } from './tile-schema.js'
import type { TileActionId, TileSecondaryType, TileValueActionId } from './tile-vocabulary.js'

export { TILE_SECONDARY_MAX, TileChoiceSchema, type TileChoice }

/** A change to the stored choice: a field given replaces it, `null` resets it to automatic. */
export interface TileChoicePatch {
  readonly primaryValue?: string | null
  readonly primaryControl?: string | null
  readonly secondaryControls?: readonly string[] | null
}
export const TileChoicePatchSchema: z.ZodType<TileChoicePatch> = z.object({
  primaryValue: tileChoiceKeyField.nullable().optional(),
  primaryControl: tileChoiceKeyField.nullable().optional(),
  secondaryControls: z.array(tileChoiceKeyField).max(TILE_SECONDARY_MAX).nullable().optional(),
})

/** The stored choice after a patch; `null` when nothing is chosen any more. */
export function applyTileChoicePatch(
  stored: TileChoice | null,
  patch: TileChoicePatch,
): TileChoice | null {
  const next: {
    primaryValue?: string
    primaryControl?: string
    secondaryControls?: readonly string[]
  } = {}
  const value = patch.primaryValue === undefined ? stored?.primaryValue : patch.primaryValue
  const control = patch.primaryControl === undefined ? stored?.primaryControl : patch.primaryControl
  const secondary =
    patch.secondaryControls === undefined ? stored?.secondaryControls : patch.secondaryControls
  if (value !== undefined && value !== null) next.primaryValue = value
  if (control !== undefined && control !== null) next.primaryControl = control
  if (secondary !== undefined && secondary !== null) next.secondaryControls = [...secondary]
  return Object.keys(next).length === 0 ? null : next
}

/** What a choice is judged against: the values and the controls the device offers now. */
export interface TileChoiceCandidates {
  readonly values: readonly { readonly key: string }[]
  readonly controls: readonly { readonly id: string; readonly slots: readonly TileChoiceSlot[] }[]
}

/**
 * The choice that applies when a person sends their OWN one (planning#1543): field by field, theirs
 * when the device offers it now, else the stored one (which itself falls back to automatic at render).
 * `secondaryControls` keeps its valid keys in order; `[]` is a choice ("none"), while a list with no
 * valid key is no choice. `null` = nothing is chosen: automatic.
 */
export function mergeOwnTileChoice(
  own: TileChoice,
  stored: TileChoice | null,
  offered: TileChoiceCandidates,
): TileChoice | null {
  const takes = (id: string, slot: TileChoiceSlot): boolean =>
    offered.controls.some((c) => c.id === id && c.slots.includes(slot))
  const value = offered.values.some((v) => v.key === own.primaryValue)
    ? own.primaryValue
    : undefined
  const control =
    own.primaryControl !== undefined && takes(own.primaryControl, 'primary')
      ? own.primaryControl
      : undefined
  // A key sent twice is one control, at its first place.
  const valid =
    own.secondaryControls === undefined
      ? undefined
      : [...new Set(own.secondaryControls)].filter((id) => takes(id, 'secondary'))
  const secondary =
    valid === undefined || (valid.length === 0 && own.secondaryControls?.length !== 0)
      ? undefined
      : valid
  return applyTileChoicePatch(stored, {
    ...(value === undefined ? {} : { primaryValue: value }),
    ...(control === undefined ? {} : { primaryControl: control }),
    ...(secondary === undefined ? {} : { secondaryControls: secondary }),
  })
}

/** The value key of a measurement. */
export const measurementValueKey = (quantity: string): string => `measurement:${quantity}`
/** The value key of a secondary control's current reading. */
export const controlValueKey = (id: TileValueActionId): string => `control:${id}`
/** The value key of a side tile, by the key of its label phrase. */
export const sideValueKey = (labelKey: string): string => `side:${labelKey}`

/**
 * The toggle controls: each group is one button whose action flips with the state, named by its head.
 * A chosen head never fights the state: while the automatic primary is a member of the group, the
 * tile keeps the automatic one (a light chosen as "Power" shows Turn on while off, Turn off while on).
 */
export const TILE_TOGGLE_GROUPS: Readonly<Record<string, readonly TileActionId[]>> = {
  turnOn: ['turnOn', 'turnOff'],
  lock: ['lock', 'unlock', 'retry'],
  open: ['open', 'close', 'stop'],
  sound: ['sound', 'silence'],
  feed: ['feed', 'cancel'],
  armAway: ['armAway', 'disarm', 'cancel'],
  armHome: ['armHome', 'disarm', 'cancel'],
  armNight: ['armNight', 'disarm', 'cancel'],
  run: ['run', 'cancel'],
  start: ['start', 'pause', 'resume'],
  dock: ['dock'],
  play: ['play', 'pause'],
}

/** The head of each toggle group, in the order a picker lists them. */
export const TILE_TOGGLE_HEADS: readonly TileActionId[] = [
  'turnOn',
  'lock',
  'open',
  'sound',
  'feed',
  'armAway',
  'armHome',
  'armNight',
  'run',
  'start',
  'dock',
  'play',
]

/** The value action each secondary control type answers to. */
export const TILE_SECONDARY_VALUE_ACTION: Readonly<Record<TileSecondaryType, TileValueActionId>> = {
  level: 'setLevel',
  speed: 'setSpeed',
  position: 'setPosition',
  setpoint: 'setSetpoint',
  modes: 'setMode',
}

/** How a control is drawn: a button that flips, a stepper, a list of modes. */
export const TILE_CHOICE_CONTROL_KINDS = ['toggle', 'stepper', 'modes'] as const
export type TileChoiceControlKind = (typeof TILE_CHOICE_CONTROL_KINDS)[number]

/** Where a control may sit: the primary button, or among the other controls. */
export const TILE_CHOICE_SLOTS = ['primary', 'secondary'] as const
export type TileChoiceSlot = (typeof TILE_CHOICE_SLOTS)[number]

export const TILE_CONTROL_LABELS: Readonly<Record<string, Phrase>> = {
  turnOn: heroPhrase('tile.choice.control.turnOn', 'Power'),
  lock: heroPhrase('tile.choice.control.lock', 'Lock'),
  open: heroPhrase('tile.choice.control.open', 'Open and close'),
  sound: heroPhrase('tile.choice.control.sound', 'Siren'),
  feed: heroPhrase('tile.choice.control.feed', 'Feed'),
  armAway: heroPhrase('tile.choice.control.armAway', 'Arm away'),
  armHome: heroPhrase('tile.choice.control.armHome', 'Arm home'),
  armNight: heroPhrase('tile.choice.control.armNight', 'Arm night'),
  run: heroPhrase('tile.choice.control.run', 'Run'),
  start: heroPhrase('tile.choice.control.start', 'Start and pause'),
  dock: heroPhrase('tile.choice.control.dock', 'Return to dock'),
  play: heroPhrase('tile.choice.control.play', 'Play and pause'),
  setLevel: heroPhrase('tile.choice.control.setLevel', 'Level'),
  setSpeed: heroPhrase('tile.choice.control.setSpeed', 'Speed'),
  setPosition: heroPhrase('tile.choice.control.setPosition', 'Position'),
  setSetpoint: heroPhrase('tile.choice.control.setSetpoint', 'Target'),
  setMode: heroPhrase('tile.choice.control.setMode', 'Mode'),
}

/** The label of a measurement that has no reading label of its own. */
export const TILE_MEASUREMENT_LABELS: Readonly<Record<string, Phrase>> = {
  contact: heroPhrase('tile.choice.value.contact', 'Contact'),
  motion: heroPhrase('tile.choice.value.motion', 'Motion'),
  text: heroPhrase('tile.choice.value.text', 'Status'),
}

/** One value a tile may lead with. `display` is what it reads now; `null` = not reported. */
export interface TileChoiceValueOf<T> {
  readonly key: string
  readonly label: T
  readonly display: T | null
}

/** One control a tile may carry. */
export interface TileChoiceControlOf<T> {
  readonly id: string
  readonly kind: TileChoiceControlKind
  readonly label: T
  readonly slots: readonly TileChoiceSlot[]
}

/** What the automatic rules pick for the device now: the "Automatic (now: …)" row of each choice. */
export interface TileChoiceAutomaticOf<T> {
  readonly value: TileChoiceValueOf<T> | null
  readonly primaryControl: TileChoiceControlOf<T> | null
  readonly secondaryControls: readonly string[]
}

/** The stored choice, the keys of it the device no longer has, and what the tile now reads. */
export interface TileChoiceOptionsOf<T> {
  readonly deviceId: number
  readonly stored: TileChoice | null
  /** The stored keys the device does not offer any more: drawn as automatic, never deleted. */
  readonly stale: readonly string[]
  readonly values: readonly TileChoiceValueOf<T>[]
  readonly controls: readonly TileChoiceControlOf<T>[]
  readonly automatic: TileChoiceAutomaticOf<T>
}
export type TileChoiceOptions = TileChoiceOptionsOf<TileText>
export type TileChoiceOptionsDraft = TileChoiceOptionsOf<Phrase>

/** One device command a control sends: what a caller must be allowed to run to use it. */
export interface TileControlCall {
  readonly cap: string
  readonly method: string
}

/**
 * The commands the device offers now behind one control (planning#1543): `unlock` on a lock that is
 * locked, every arm action of an alarm. The hub judges a caller's level on it; it never leaves the hub.
 */
export interface TileControlCalls {
  readonly id: string
  readonly calls: readonly TileControlCall[]
}

/** What the hero answers the hub about a choice: the picker's options and the commands behind each control. */
export type HeroTileChoiceOptions = TileChoiceOptions & {
  readonly controlCalls: readonly TileControlCalls[]
}

const ValueSchema = z.object({
  key: z.string(),
  label: TileTextSchema,
  display: TileTextSchema.nullable(),
})
const ControlSchema = z.object({
  id: z.string(),
  kind: z.enum(TILE_CHOICE_CONTROL_KINDS),
  label: TileTextSchema,
  slots: z.array(z.enum(TILE_CHOICE_SLOTS)),
})
export const TileChoiceOptionsSchema: z.ZodType<TileChoiceOptions> = z.object({
  deviceId: z.number().int(),
  stored: TileChoiceSchema.nullable(),
  stale: z.array(z.string()),
  values: z.array(ValueSchema),
  controls: z.array(ControlSchema),
  automatic: z.object({
    value: ValueSchema.nullable(),
    primaryControl: ControlSchema.nullable(),
    secondaryControls: z.array(z.string()),
  }),
})
export const HeroTileChoiceOptionsSchema: z.ZodType<HeroTileChoiceOptions> =
  TileChoiceOptionsSchema.and(
    z.object({
      controlCalls: z.array(
        z.object({
          id: z.string(),
          calls: z.array(z.object({ cap: z.string(), method: z.string() })),
        }),
      ),
    }),
  )
