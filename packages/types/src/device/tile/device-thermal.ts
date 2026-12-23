/**
 * The temperatures of a device that LEADS with the temperature it measures (planning#1524), from
 * its raw cap slices to the numbers a tile carries. ONE path, two readers: the hero model keeps
 * `heroThermalOfDevice` (which the tile then projects with `tileThermalOf`), and a camera's quick
 * control of the same device calls `deviceTileThermal`, which is exactly those two in a row. A
 * thermostat's cell under a notification and its tile can therefore never say two temperatures.
 */
import { ClimateControlStatusSchema } from '../../capabilities/climate-control.cap.js'
import { WaterHeaterStatusSchema } from '../../capabilities/water-heater.cap.js'
import { climateTargets, deriveClimateView } from '../hero/climate-view.js'
import type { HeroThermal } from '../hero/hero-model.js'
import { leadsWithOwnTemperature } from './level-spec.js'
import { tileIdentityOf } from './tile-identity.js'
import type { TileThermal } from './tile-schema.js'

/** What the temperatures of a device are read from. */
export interface DeviceThermalInput {
  readonly type: string
  readonly role: string | null
  readonly online: boolean
  /** Kebab cap names the device is bound to. */
  readonly caps: readonly string[]
  /** Raw runtime slice per cap name; absent or unparsable = not answered. */
  readonly slices: Readonly<Record<string, unknown>>
}

/** One cap that reads a device's own temperatures off its slice. */
interface ThermalSource {
  readonly cap: string
  readonly read: (raw: unknown) => HeroThermal | undefined
}

/** In the order the first answer wins: the thermostat before the water heater. */
const THERMAL_SOURCES: readonly ThermalSource[] = [
  {
    cap: 'climate-control',
    read: (raw) => {
      const parsed = ClimateControlStatusSchema.safeParse(raw)
      if (!parsed.success) return undefined
      const view = deriveClimateView(parsed.data)
      return { current: view.measured, ...climateTargets(view) }
    },
  },
  {
    cap: 'water-heater',
    read: (raw) => {
      const parsed = WaterHeaterStatusSchema.safeParse(raw)
      // A water heater that reports no operation mode is unknown: it says no temperature.
      if (!parsed.success || parsed.data.operationMode === null) return undefined
      return {
        current: parsed.data.currentTemp,
        target: parsed.data.targetTemp,
        targetRange: null,
      }
    },
  },
]

/**
 * The temperatures the device carries as numbers. Only a kind that leads with its own measured
 * temperature has them (`leadsWithOwnTemperature`: a thermostat, a water heater): a heat pump or
 * a vehicle binds the same cap and says its state. An offline device's last reading is no longer
 * current, so it says no temperature at all (D393).
 */
export function heroThermalOfDevice(input: DeviceThermalInput): HeroThermal | undefined {
  if (!input.online) return undefined
  const identity = tileIdentityOf(input.type, input.role)
  if (!leadsWithOwnTemperature(identity.kind, identity.role)) return undefined
  for (const source of THERMAL_SOURCES) {
    if (!input.caps.includes(source.cap)) continue
    const thermal = source.read(input.slices[source.cap])
    if (thermal !== undefined) return thermal
  }
  return undefined
}

/** One decimal, no trailing zero: 20.94 -> 20.9, 19 -> 19. */
const oneDecimal = (value: number): number => Number(value.toFixed(1))

/**
 * The unit the hub holds every temperature in. The tile's thermal numbers are IN this unit, and
 * `tileThermalOf` is the one place that pairs them with it: a display unit would convert the
 * numbers and name the unit there, together, so a label can never disagree with its number.
 */
const HUB_TEMPERATURE_UNIT: TileThermal['unit'] = '°C'

/** A model's temperatures as the tile carries them: numbers in `unit`. Absent when it names none. */
export function tileThermalOf(thermal: HeroThermal | undefined): TileThermal | undefined {
  if (thermal === undefined) return undefined
  return {
    current: thermal.current === null ? null : oneDecimal(thermal.current),
    target: thermal.target === null ? null : oneDecimal(thermal.target),
    targetRange:
      thermal.targetRange === null
        ? null
        : {
            low: oneDecimal(thermal.targetRange.low),
            high: oneDecimal(thermal.targetRange.high),
          },
    unit: HUB_TEMPERATURE_UNIT,
  }
}

/** The tile's `thermal` of a device, straight from its slices: what its tile carries, by construction. */
export function deviceTileThermal(input: DeviceThermalInput): TileThermal | undefined {
  return tileThermalOf(heroThermalOfDevice(input))
}
