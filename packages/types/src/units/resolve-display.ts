/**
 * Which unit and precision a stored base-unit reading is SHOWN in — the one rule behind
 * `resolveSensorDisplay` (ui-library) and the hub's `deviceTiles.readValues`. A per-device /
 * per-cap override wins over the role default, which wins over the display preference
 * (metric by default); an override that cannot convert from the quantity's base unit is ignored.
 */
import type { DeviceDisplayOverride, RoleDisplayDefault } from '../device/device-management.js'
import { canConvertUnit } from './convert.js'
import {
  DEFAULT_DISPLAY_PREFERENCE,
  type DisplayPreference,
  type ReadingQuantity,
  baseUnitOf,
  displayUnitFor,
} from './quantity.js'
import { normalizeUnit } from '../device/source-info.js'

export interface ReadingDisplayInput {
  readonly display?: DeviceDisplayOverride | undefined
  /** Cap name for `perCap` refinement. */
  readonly capName?: string | undefined
  readonly roleDefault?: RoleDisplayDefault | undefined
  readonly quantity?: ReadingQuantity | undefined
  /** The device's chosen quantity when `quantity` is `device`. */
  readonly deviceQuantity?: ReadingQuantity | undefined
  /** Precision declared on the reading, when no override sets one. */
  readonly declarationPrecision?: number | undefined
  readonly preference?: DisplayPreference | undefined
}

export interface ReadingDisplay {
  /** The concrete quantity (`device` resolved), when known. */
  readonly quantity: ReadingQuantity | undefined
  readonly preference: DisplayPreference
  readonly base: string | undefined
  /** `''` when the quantity has no unit. */
  readonly unit: string
  /** `undefined` = auto-format. */
  readonly precision: number | undefined
  /** An operator unit override is in force (the value must be converted by hand). */
  readonly overrideOk: boolean
}

export function resolveReadingDisplay(input: ReadingDisplayInput): ReadingDisplay {
  const perCap = input.capName !== undefined ? input.display?.perCap?.[input.capName] : undefined
  const precision =
    perCap?.precision ??
    input.display?.precision ??
    input.roleDefault?.precision ??
    input.declarationPrecision
  let quantity = input.quantity
  if (quantity === 'device') {
    const chosen = input.deviceQuantity
    quantity = chosen === undefined || chosen === 'device' ? undefined : chosen
  }
  const preference = input.preference ?? DEFAULT_DISPLAY_PREFERENCE
  const base = quantity === undefined ? undefined : baseUnitOf(quantity)
  const preferred = quantity === undefined ? undefined : displayUnitFor(quantity, preference)
  const raw = perCap?.unit ?? input.display?.unit ?? input.roleDefault?.unit
  const overrideUnit = raw === undefined ? undefined : (normalizeUnit(raw) ?? raw)
  const overrideOk =
    overrideUnit !== undefined &&
    base !== undefined &&
    overrideUnit !== base &&
    canConvertUnit(base, overrideUnit)
  const unit = overrideOk ? overrideUnit : (preferred ?? '')
  return { quantity, preference, base, unit, precision, overrideOk }
}
