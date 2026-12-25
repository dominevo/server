/** A rule in words: "Lights on", "Batteries under 20 %", and what an empty list of it says. */
import {
  baseUnitOf,
  canConvertUnit,
  convertUnit,
  type DeviceRule,
  groupTemplate,
  type ReadingQuantity,
  readComputedValue,
  readDeviceRule,
} from '@dominevo/types'
import { autoWidgetOf, type DashboardWidget } from '@dominevo/types/client'
import type { TFunction } from 'i18next'
import {
  Activity,
  BatteryLow,
  CircleGauge,
  DoorOpen,
  Droplets,
  Fan,
  Flame,
  Gauge,
  Lightbulb,
  Lock,
  type LucideIcon,
  Music,
  PersonStanding,
  PlugZap,
  Sun,
  Thermometer,
  ThermometerSun,
  ToggleRight,
  UserRound,
  Waves,
  Zap,
  Blinds,
  Pipette,
} from 'lucide-react'
import { numberText } from './number-text'
import { madeOfText } from './value-texts'

export type RuleKind = DeviceRule['kind']

export const KIND_ICONS: Readonly<Record<RuleKind, LucideIcon>> = {
  light: Lightbulb,
  switch: ToggleRight,
  contact: DoorOpen,
  lock: Lock,
  cover: Blinds,
  battery: BatteryLow,
  temperature: Thermometer,
  humidity: Droplets,
  power: Zap,
  energy: PlugZap,
  motion: PersonStanding,
  occupancy: UserRound,
  leak: Waves,
  smoke: Flame,
  fan: Fan,
  valve: Pipette,
  climate: ThermometerSun,
  'media-player': Music,
  illuminance: Sun,
  pressure: Gauge,
  numeric: CircleGauge,
  binary: Activity,
}

/** The quantity of the number a rule compares; none for what is on or off. */
export function quantityOf(kind: RuleKind): ReadingQuantity | undefined {
  const template = groupTemplate(kind)
  return template?.family === 'numeric' && kind !== 'numeric' ? template.quantity : undefined
}

export const isNumeric = (kind: RuleKind): boolean => groupTemplate(kind)?.family === 'numeric'

/** The unit the household reads it in, once the hub said it; else the one it is stored in. */
export interface TextOptions {
  readonly t: TFunction
  readonly language: string
  readonly unit?: string | undefined
}

function limitText(kind: RuleKind, value: number, { language, unit }: TextOptions): string {
  const quantity = quantityOf(kind)
  const base = (quantity && baseUnitOf(quantity)) ?? ''
  const shown = unit !== undefined && unit !== '' && canConvertUnit(base, unit) ? unit : base
  const number = shown === base ? value : convertUnit(value, base, shown)
  return `${numberText(number, null, language)} ${shown}`.trim()
}

export function ruleName({ kind, test }: DeviceRule, options: TextOptions): string {
  const { t } = options
  const name = t(`dashboards.auto.kind.${kind}`)
  if (test === 'any') return name
  if (typeof test === 'string') return `${name} ${t(`dashboards.auto.${test}.${kind}`)}`
  const { operator, value } = test
  const [low, high] = Array.isArray(value) ? value : [value, value]
  return t(`dashboards.auto.limit.${operator}`, {
    name,
    value: limitText(kind, low, options),
    high: limitText(kind, high, options),
  })
}

/** What an automatic widget is called without a name of its own; nothing for a rule of another version. */
export function autoName(widget: DashboardWidget, options: TextOptions): string | undefined {
  const kind = autoWidgetOf(widget)
  if (kind === null) return undefined
  const value = kind === 'computed-value' ? readComputedValue(widget.config) : null
  if (value?.ok === false) return undefined
  if (value !== null && value.spec.op !== 'count') {
    return madeOfText(value.spec.op, value.spec.inputs.length, options.t)
  }
  const read = readDeviceRule(widget.config['rule'])
  return read.ok ? ruleName(read.rule, options) : undefined
}

/** The good news of an empty list, by what it looks for. */
const ALL_WELL: Readonly<Record<string, string>> = {
  'light:active': 'allOff',
  'switch:active': 'allOff',
  'fan:active': 'allOff',
  'contact:active': 'allClosed',
  'cover:active': 'allClosed',
  'valve:active': 'allClosed',
  'lock:inactive': 'allLocked',
  'leak:active': 'allClear',
  'smoke:active': 'allClear',
}

/** `null` when finding nothing is neither good nor bad. */
export function allWellText({ kind, test }: DeviceRule, t: TFunction): string | null {
  const key = typeof test === 'string' ? ALL_WELL[`${kind}:${test}`] : undefined
  return key === undefined ? null : t(`dashboards.auto.${key}`)
}
