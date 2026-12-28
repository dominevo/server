/**
 * Fills the page parts of a hero (planning#1422) from the device's slices and from what its provider answered.
 * A read that did not answer leaves its part out; it is never guessed as "the device has none".
 */
import { ColorStatusSchema } from '../../capabilities/color.cap.js'
import { ControlStatusSchema } from '../../capabilities/control.cap.js'
import { LockControlStatusSchema } from '../../capabilities/lock-control.cap.js'
import { type SirenOptions, SirenStatusSchema } from '../../capabilities/siren.cap.js'
import { type SwitchOptions, SwitchStatusSchema } from '../../capabilities/switch.cap.js'
import { tryConvertDelta, tryConvertUnit } from '../../units/convert.js'
import type { DisplayPreference, ReadingQuantity } from '../../units/quantity.js'
import { resolveReadingDisplay } from '../../units/resolve-display.js'
import type { DeviceDisplayOverride } from '../device-management.js'
import { DeviceFeature } from '../device-type.js'
import {
  LIGHT_PALETTE,
  LIGHT_WHITE_MAX_K,
  LIGHT_WHITE_MIN_K,
  LIGHT_WHITE_STEP_K,
  lightColorOf,
  lightKelvinOf,
} from '../light-color.js'
import { action } from './hero-contribution-kit.js'
import { type Draft, heroPhrase, NOT_REPORTED_PHRASE } from './hero-draft.js'
import { alarmPart } from './hero-page-alarm.js'
import { appliancePart } from './hero-page-appliance.js'
import { climatePart } from './hero-page-climate.js'
import { mediaPart } from './hero-page-media.js'
import type {
  HeroPageControl,
  HeroPageFan,
  HeroPageLight,
  HeroPageLock,
  HeroPageParts,
  HeroPageReading,
  HeroPageSiren,
  HeroPageSirenAmount,
} from './hero-page-schema.js'
import { isKnownChangeTime } from '../level-change-stamp.js'

/** The door contact linked to a lock; `open: null` = it has not said, `deviceId: null` = it cannot be found. */
export interface LinkedDoor {
  readonly deviceId: number | null
  readonly name: string
  readonly open: boolean | null
}

/** What only the reader of the devices can answer; absent = not asked, or it did not answer. */
export interface HeroPageAnswers {
  readonly dateTimeShape?: 'date' | 'time' | 'datetime'
  readonly display?: DeviceDisplayOverride
  /** `null` = no contact is linked, or the person asking may not see it. */
  readonly lockDoor?: LinkedDoor | null
  readonly fanPresets?: readonly { readonly id: string; readonly name: string }[]
  readonly sirenOptions?: SirenOptions
  /** The names the device gives its programmes. */
  readonly dishwasherPrograms?: readonly { readonly key: string; readonly name: string }[]
}

export interface HeroPageInput {
  readonly deviceId: number
  readonly type: string
  readonly role: string | null
  readonly caps: readonly string[]
  readonly features: readonly string[]
  readonly slices: Readonly<Record<string, unknown>>
  readonly implementedMethods?: Readonly<Record<string, readonly string[]>>
  readonly quantity: ReadingQuantity | null
  readonly switchOptions?: SwitchOptions
  readonly answers: HeroPageAnswers
}

const implemented = (input: HeroPageInput, cap: string, method: string): boolean =>
  input.implementedMethods?.[cap]?.includes(method) ?? true

function powerCycleOf(input: HeroPageInput): Draft<HeroPageParts> {
  if (!input.caps.includes('switch') || input.switchOptions === undefined) return {}
  const cycles =
    input.switchOptions.supportsPowerCycle && implemented(input, 'switch', 'powerCycle')
  return {
    powerCycle: cycles
      ? action(
          'switch.power-cycle',
          heroPhrase('core.powerSource.powerSupply.restart', 'Restart'),
          'rotate-cw',
          'switch',
          'powerCycle',
          {},
          'normal',
          'press',
        )
      : null,
  }
}

function sinceOf(kind: HeroPageKind, input: HeroPageInput): Draft<HeroPageParts> {
  if (kind === 'control') {
    const value = ControlStatusSchema.safeParse(input.slices['control'])
    return value.success && isKnownChangeTime(value.data.lastChangedAt)
      ? { since: value.data.lastChangedAt }
      : {}
  }
  const slice = SwitchStatusSchema.safeParse(input.slices['switch'])
  return slice.success && slice.data.on !== null && isKnownChangeTime(slice.data.lastChangedAt)
    ? { since: slice.data.lastChangedAt }
    : {}
}

function lightOf(input: HeroPageInput): Draft<HeroPageLight> {
  const has = (feature: DeviceFeature): boolean => input.features.includes(feature)
  const parsed = ColorStatusSchema.safeParse(input.slices['color'])
  const slice = parsed.success ? parsed.data : null
  const colored = has(DeviceFeature.LightColorRgb) || has(DeviceFeature.LightColorHsv)
  return {
    current: lightColorOf(slice),
    colors: colored
      ? LIGHT_PALETTE.map((rgb) => ({
          rgb: { ...rgb },
          call: {
            cap: 'color',
            method: 'setColor',
            args: { color: { mode: 'rgb', rgb: { ...rgb } } },
          },
        }))
      : [],
    white: has(DeviceFeature.LightColorMired)
      ? {
          kelvin: lightKelvinOf(slice),
          min: LIGHT_WHITE_MIN_K,
          max: LIGHT_WHITE_MAX_K,
          step: LIGHT_WHITE_STEP_K,
          call: { cap: 'color', method: 'setColor', args: { color: { mode: 'mired' } } },
          valueArg: 'color.colorTemperature',
        }
      : null,
  }
}

/** The number in the unit it is shown in under `preference`: the device's own override first, as on every surface. */
function numberReading(
  input: HeroPageInput,
  preference: DisplayPreference,
): Draft<HeroPageReading> {
  const { base, unit } = resolveReadingDisplay({
    display: input.answers.display,
    capName: 'control',
    quantity: input.quantity ?? undefined,
    preference,
  })
  const asReported = { unit: unit === '' ? null : unit, scale: 1, offset: 0 }
  if (base === undefined || unit === '' || unit === base) return asReported
  const offset = tryConvertUnit(0, base, unit)
  const scale = tryConvertDelta(1, base, unit)
  // A label with another unit's number under it would be a lie.
  return offset === undefined || scale === undefined
    ? { ...asReported, unit: base }
    : { unit, scale, offset }
}

function controlOf(input: HeroPageInput): Draft<HeroPageParts> {
  const slice = ControlStatusSchema.safeParse(input.slices['control'])
  if (!slice.success) return {}
  const { kind, value } = slice.data
  if (kind !== 'datetime') {
    const { precision } = resolveReadingDisplay({
      display: input.answers.display,
      capName: 'control',
      quantity: input.quantity ?? undefined,
    })
    const numeric = kind === 'numeric'
    const control: Draft<HeroPageControl> = {
      reads: numeric
        ? {
            by: input.quantity === 'temperature' ? 'temperature' : 'system',
            metric: numberReading(input, 'metric'),
            imperial: numberReading(input, 'imperial'),
          }
        : null,
      precision: numeric ? (precision ?? null) : null,
      dateTime: null,
    }
    return { control }
  }
  return {
    control: {
      reads: null,
      precision: null,
      dateTime: {
        shape: input.answers.dateTimeShape ?? 'datetime',
        value: typeof value === 'string' && value !== '' ? value : null,
        call: { cap: 'control', method: 'setValue', args: { control: { kind: 'datetime' } } },
        valueArg: 'control.value',
      },
    },
  }
}

function lockOf(input: HeroPageInput): Draft<HeroPageParts> {
  const door = input.answers.lockDoor
  if (door === undefined) return {}
  const slice = LockControlStatusSchema.safeParse(input.slices['lock-control'])
  const state = slice.success ? slice.data.state : null
  const latch = input.features.includes(DeviceFeature.LockOpen) && state !== 'jammed'
  const lock: Draft<HeroPageLock> = {
    door: door === null ? null : { ...door },
    doorOpen: state === 'door-open' || door?.open === true,
    latch:
      latch && implemented(input, 'lock-control', 'open')
        ? action(
            'lock.open',
            heroPhrase('access.lockControls.open', 'Open latch'),
            'door-open',
            'lock-control',
            'open',
            {},
            'normal',
            'press',
          )
        : null,
  }
  return { lock }
}

function fanOf(input: HeroPageInput): Draft<HeroPageParts> {
  if (!input.caps.includes('fan-control')) return { fan: { saved: [] } }
  const presets = input.answers.fanPresets
  if (presets === undefined) return {}
  const fan: Draft<HeroPageFan> = {
    saved: presets.map(({ id, name }) => ({
      id,
      name,
      call: { cap: 'fan-presets', method: 'applyPreset', args: { presetId: id } },
    })),
  }
  return { fan }
}

/** A list as declared, or a range spelled out by its step; fewer than two values is no choice. */
function amountOf(
  arg: HeroPageSirenAmount['arg'],
  list: readonly number[] | null,
  range: { readonly min: number; readonly max: number; readonly step: number } | null,
): Draft<HeroPageSirenAmount>[] {
  const count = range === null ? 0 : Math.floor((range.max - range.min) / range.step + 1e-9) + 1
  const declared =
    list ??
    (range === null
      ? []
      : Array.from({ length: Math.max(0, count) }, (_, i) =>
          Number((range.min + i * range.step).toFixed(3)),
        ))
  const values = [...new Set(declared)].sort((a, b) => a - b)
  return values.length < 2 ? [] : [{ arg, values }]
}

/** Each command goes to the siren's own cap, or to its `switch` where the provider has no such method. */
function sirenOf(input: HeroPageInput): Draft<HeroPageParts> {
  const own = input.caps.includes('siren')
  const options = input.answers.sirenOptions
  if (own ? options === undefined : !input.caps.includes('switch')) return {}
  const status = SirenStatusSchema.safeParse(input.slices['siren'])
  const power = SwitchStatusSchema.safeParse(input.slices['switch'])
  const sounding = status.success ? status.data.active : power.success ? power.data.on : null
  const sound = heroPhrase('page.siren.sound', 'Sound')
  const stop = heroPhrase('page.siren.stop', 'Stop')
  const bySwitch =
    input.caps.includes('switch') &&
    input.switchOptions?.supportsSetState !== false &&
    implemented(input, 'switch', 'setState')
  const triggers = own && implemented(input, 'siren', 'trigger')
  const stops = own && implemented(input, 'siren', 'stop')
  const siren: Draft<HeroPageSiren> = {
    sounding,
    title:
      sounding === null
        ? NOT_REPORTED_PHRASE
        : sounding
          ? heroPhrase('page.siren.sounding', 'Sounding')
          : heroPhrase('page.siren.silent', 'Silent'),
    endsAt: sounding === true && status.success ? status.data.activeUntil : null,
    estimated: status.success && status.data.activeUntilEstimated,
    sound: triggers
      ? action('siren.sound', sound, 'siren', 'siren', 'trigger', {}, 'primary', 'press')
      : bySwitch
        ? action(
            'siren.sound',
            sound,
            'siren',
            'switch',
            'setState',
            { on: true },
            'primary',
            'press',
          )
        : null,
    stop: stops
      ? action('siren.stop', stop, 'square', 'siren', 'stop')
      : bySwitch
        ? action('siren.stop', stop, 'square', 'switch', 'setState', { on: false })
        : null,
    // Only the siren's own trigger takes a duration.
    amounts:
      !triggers || options === undefined
        ? []
        : [
            ...amountOf('durationSeconds', options.allowedSeconds, options.rangeSeconds),
            ...amountOf('plays', options.allowedPlays, options.rangePlays),
          ],
  }
  return { siren }
}

/** Which page a device has: the kinds whose parts are filled. */
export type HeroPageKind =
  | 'light'
  | 'control'
  | 'lock'
  | 'fan'
  | 'siren'
  | 'climate'
  | 'appliance'
  | 'media'
  | 'alarm'
  | null

export function heroPageParts(kind: HeroPageKind, input: HeroPageInput): Draft<HeroPageParts> {
  return {
    ...sinceOf(kind, input),
    ...powerCycleOf(input),
    ...(kind === 'light' ? { light: lightOf(input) } : {}),
    ...(kind === 'control' ? controlOf(input) : {}),
    ...(kind === 'lock' ? lockOf(input) : {}),
    ...(kind === 'fan' ? fanOf(input) : {}),
    ...(kind === 'siren' ? sirenOf(input) : {}),
    ...(kind === 'climate' ? climatePart(input) : {}),
    ...(kind === 'appliance' ? appliancePart(input) : {}),
    ...(kind === 'media' ? mediaPart(input) : {}),
    ...(kind === 'alarm' ? alarmPart(input) : {}),
  }
}

/** The parts that command the device, under the ids `gated` names them by. */
export function commandedPageParts(page: Draft<HeroPageParts>): readonly string[] {
  return [
    ...(page.powerCycle == null ? [] : ['page.powerCycle']),
    ...(
      [
        'light',
        'control',
        'lock',
        'fan',
        'siren',
        'climate',
        'appliance',
        'media',
        'alarm',
      ] as const
    ).flatMap((part) => (page[part] === undefined ? [] : [`page.${part}`])),
  ]
}
