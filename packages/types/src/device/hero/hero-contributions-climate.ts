/**
 * The climate family's contributions to a hero (D1023): `climate-control`,
 * `water-heater`, `heating-valve`, and the read-only sensors. Capabilities
 * contribute, types never do (D14). A slice that is absent or does not parse is
 * "not answered": the state reads unknown, no row is drawn (D315, D393).
 */
import {
  AirQualitySensorStatusSchema,
  type AirQualitySensorStatus,
} from '../../capabilities/air-quality-sensor.cap.js'
import { AmbientLightSensorStatusSchema } from '../../capabilities/ambient-light-sensor.cap.js'
import { CarbonMonoxideStatusSchema } from '../../capabilities/carbon-monoxide.cap.js'
import {
  ClimateControlStatusSchema,
  type HvacMode,
} from '../../capabilities/climate-control.cap.js'
import { EnumSensorStatusSchema } from '../../capabilities/enum-sensor.cap.js'
import { HeatingValveStatusSchema } from '../../capabilities/heating-valve.cap.js'
import { HumiditySensorStatusSchema } from '../../capabilities/humidity-sensor.cap.js'
import { NumericSensorStatusSchema } from '../../capabilities/numeric-sensor.cap.js'
import { PressureSensorStatusSchema } from '../../capabilities/pressure-sensor.cap.js'
import { TemperatureSensorStatusSchema } from '../../capabilities/temperature-sensor.cap.js'
import { WaterHeaterStatusSchema } from '../../capabilities/water-heater.cap.js'
import { baseUnitOf } from '../../units/quantity.js'
import { DeviceFeature } from '../device-type.js'
import {
  action,
  contribution,
  fact,
  measured,
  reading,
  type HeroContribution,
} from './hero-contribution-kit.js'
import { waterHeaterHeatOf } from './heating-activity.js'
import type { HeroFragment } from './hero-fragment.js'
import {
  airQualityMeasurement,
  emptyMeasurement,
  HOT_ABOVE_C,
  humidityMeasurement,
  illuminanceMeasurement,
  temperatureMeasurement,
  textMeasurement,
} from './hero-measurement.js'
import type { HeroMeasurement } from './hero-measurement.js'
import type { HeroControl, HeroFact, HeroRow, HeroSideTile } from './hero-model.js'
import type { HeroSceneMode } from './hero-scene.js'
import {
  climateStatusText,
  climateTileStateOf,
  deriveClimateView,
  fanLabelOf,
  modeLabelsOf,
  formatDegrees,
  levelWithin,
  rangeFrom,
  recordedOnMode,
  thermalStatusText,
  type ClimateSetpointRange,
} from './climate-view.js'
import { type Draft, type HeroPhrase, heroNumber, heroPhrase, heroValue } from './hero-draft.js'

const same = (text: string | HeroPhrase): HeroPhrase => heroValue(text)

function tile(id: string, label: HeroPhrase, value: string | HeroPhrase): Draft<HeroSideTile> {
  return { id, label, value: same(value) }
}

function setpointSlider(
  id: string,
  cap: string,
  method: string,
  valueArg: string,
  value: number | null,
  range: ClimateSetpointRange,
): Draft<HeroControl> {
  return {
    kind: 'slider',
    id,
    label: heroPhrase('climate.setpointSlider.label', 'Target'),
    value,
    min: range.min,
    max: range.max,
    step: range.step,
    unit: '°',
    call: { cap, method, args: {} },
    valueArg,
  }
}

function setpointRow(
  status: HeroPhrase | null,
  slider: Draft<HeroControl> | null,
): readonly Draft<HeroRow>[] {
  return slider === null
    ? []
    : [{ id: 'setpoint', icon: 'thermometer', status, controls: [slider] }]
}

// ── climate-control ────────────────────────────────────────────────────────

const climateContribution = contribution(
  'climate-control',
  ClimateControlStatusSchema,
  (slice, ctx): HeroFragment => {
    if (slice === undefined) return { reading: reading('climate-control', 'unknown') }
    const view = deriveClimateView(slice)
    const status = climateStatusText(view)
    const facts: Draft<HeroFact>[] = []
    if (status !== null) facts.push(fact('climate', 'thermometer', status))
    if (view.humidity !== null) {
      facts.push(fact('humidity', 'droplets', same(`${Math.round(view.humidity)}%`)))
    }
    if (view.targetHumidity !== null) {
      facts.push(fact('humidity', 'droplets', same(`→ ${Math.round(view.targetHumidity)}%`)))
    }
    const left: Draft<HeroSideTile>[] = []
    const right: Draft<HeroSideTile>[] = []
    if (view.measured !== null)
      left.push(
        tile(
          'temperature',
          heroPhrase('climate.climate.tiles.left.indoor', 'Indoor'),
          formatDegrees(view.measured),
        ),
      )
    if (view.humidity !== null) {
      left.push(
        tile(
          'humidity',
          heroPhrase('climate.climate.tiles.left.humidity', 'Humidity'),
          `${Math.round(view.humidity)}%`,
        ),
      )
    }

    const modeControls: Draft<HeroControl>[] = [
      {
        kind: 'picker',
        id: 'climate.mode',
        label: heroPhrase('climate.climate.modeControls.label', 'Mode'),
        current: view.mode,
        // "Off" is a mode here: the card draws no separate power row, the last segment switches the device off.
        options: [
          ...view.availableModes.filter((m) => m !== 'off'),
          ...view.availableModes.filter((m) => m === 'off'),
        ],
        optionLabels: modeLabelsOf(view.availableModes),
        call: { cap: 'climate-control', method: 'setMode', args: {} },
        valueArg: 'mode',
      },
    ]
    if (slice.availablePresets.length > 0) {
      modeControls.push({
        kind: 'picker',
        id: 'climate.preset',
        label: heroPhrase('climate.climate.presetControl.label', 'Preset'),
        current: slice.preset === '' ? null : slice.preset,
        options: [...slice.availablePresets],
        call: { cap: 'climate-control', method: 'setPreset', args: {} },
        valueArg: 'preset',
      })
    }
    const fanControls: Draft<HeroControl>[] = []
    if (slice.availableFanModes.length > 0) {
      fanControls.push({
        kind: 'picker',
        id: 'climate.fan',
        label: heroPhrase('climate.climate.fanControl.label', 'Fan'),
        current: slice.fanMode === '' ? null : slice.fanMode,
        options: [...slice.availableFanModes],
        optionLabels: Object.fromEntries(slice.availableFanModes.map((m) => [m, fanLabelOf(m)])),
        call: { cap: 'climate-control', method: 'setFanMode', args: {} },
        valueArg: 'fanMode',
      })
    }
    const swing = (
      id: string,
      label: HeroPhrase,
      method: string,
      on: boolean | null,
      feature: DeviceFeature,
    ): Draft<HeroControl>[] =>
      ctx.features.includes(feature)
        ? [
            {
              kind: 'toggle',
              id,
              label: label,
              on,
              turnOn: action(`${id}.on`, label, 'wind', 'climate-control', method, {
                on: true,
              }),
              turnOff: action(`${id}.off`, label, 'wind', 'climate-control', method, {
                on: false,
              }),
            },
          ]
        : []
    fanControls.push(
      ...swing(
        'climate.swing-vertical',
        heroPhrase('climate.climate.swingVertical', 'Swing vertical'),
        'setSwingVertical',
        slice.swingVertical,
        DeviceFeature.ClimateSwingVertical,
      ),
      ...swing(
        'climate.swing-horizontal',
        heroPhrase('climate.climate.swingHorizontal', 'Swing horizontal'),
        'setSwingHorizontal',
        slice.swingHorizontal,
        DeviceFeature.ClimateSwingHorizontal,
      ),
    )

    // A fan, a preset and a louvre are optional commands: no control for one the provider does not implement.
    const offered = (c: Draft<HeroControl>): boolean => {
      const call = c.kind === 'action' ? c.action.call : c.kind === 'toggle' ? c.turnOn.call : c.call
      return ctx.implementedMethods?.[call.cap]?.includes(call.method) ?? true
    }
    const offeredFan = fanControls.filter(offered)
    const rows: Draft<HeroRow>[] = [
      {
        id: 'climate-mode',
        icon: 'thermometer',
        status: view.modeLabel,
        controls: modeControls.filter(offered),
      },
    ]
    if (offeredFan.length > 0) {
      rows.push({
        id: 'climate-fan',
        icon: 'fan',
        status: slice.fanMode === '' ? null : same(slice.fanMode),
        controls: offeredFan,
      })
    }
    rows.push(
      ...setpointRow(
        view.target === null ? null : same(formatDegrees(view.target)),
        view.range === null || view.target === null
          ? null
          : setpointSlider(
              'climate.target',
              'climate-control',
              'setTarget',
              'target',
              view.target,
              view.range,
            ),
      ),
    )

    const sceneMode: HeroSceneMode | null = view.sceneMode
    return {
      reading: reading('climate-control', view.isOff ? 'off' : 'on'),
      tileState: { kind: 'climate', state: climateTileStateOf(slice) },
      title: view.modeLabel,
      ...(view.isOff || slice.fanMode === ''
        ? {}
        : {
            caption: heroPhrase('climate.climate.caption.else', '{modeLabel} · fan {fan}', {
              modeLabel: view.modeLabel,
              fan: fanLabelOf(slice.fanMode),
            }),
          }),
      facts,
      ...(left.length === 0 && right.length === 0 ? {} : { tiles: { left, right } }),
      scene: {
        ...(sceneMode === null ? {} : { mode: sceneMode }),
        ...(view.level === null ? {} : { level: view.level }),
      },
      // On returns to the mode the device last ran (kept by the mirror), else the first it accepts in a fixed order.
      ...(view.onMode === null
        ? {}
        : {
            ownPower: {
              source: 'climate-control' as const,
              on: !view.isOff,
              assumed: false,
              turnOn: action(
                'own-power.on',
                heroPhrase('climate.climate.ownPower.turnOn.else', 'Turn on'),
                'power',
                'climate-control',
                'setMode',
                { mode: view.onMode },
              ),
              turnOff: action(
                'own-power.off',
                heroPhrase('climate.climate.ownPower.turnOff.else', 'Turn off'),
                'power-off',
                'climate-control',
                'setMode',
                { mode: 'off' satisfies HvacMode },
              ),
            },
          }),
      rows,
    }
  },
)

// ── water-heater ───────────────────────────────────────────────────────────

const WATER_ON_PREFERENCE: readonly string[] = ['eco', 'electric', 'heat_pump', 'performance']

/**
 * The mode a water heater's "turn on" starts: the mode it last ran when it still accepts it, else
 * the fixed order; `null` only when it has no running mode. One rule for the hero's power button
 * and a camera's quick control, as `climateOnModeOf` is for a thermostat.
 */
export function waterHeaterOnModeOf(
  available: readonly string[],
  last: string | undefined,
): string | null {
  const candidates = available.filter((m) => m !== 'off')
  return (
    recordedOnMode(candidates, last) ??
    WATER_ON_PREFERENCE.find((m) => candidates.includes(m)) ??
    candidates[0] ??
    null
  )
}

function capitalised(word: string): HeroPhrase {
  const label = word.charAt(0).toUpperCase() + word.slice(1).replace(/_/g, ' ')
  return same(label)
}

const waterHeaterContribution = contribution(
  'water-heater',
  WaterHeaterStatusSchema,
  (slice): HeroFragment => {
    if (slice === undefined || slice.operationMode === null) {
      return { reading: reading('climate-control', 'unknown') }
    }
    const isOff = slice.operationMode === 'off'
    const label = capitalised(slice.operationMode)
    const status = thermalStatusText(slice.targetTemp, slice.currentTemp)
    const range = rangeFrom(slice.minTemp, slice.maxTemp, 1)
    const onMode = waterHeaterOnModeOf(slice.availableModes, slice.lastActiveMode)

    const modeControls: Draft<HeroControl>[] = [
      {
        kind: 'picker',
        id: 'water-heater.mode',
        label: heroPhrase('climate.waterHeater.modeControls.label', 'Mode'),
        current: slice.operationMode,
        options: [...slice.availableModes],
        call: { cap: 'water-heater', method: 'setOperationMode', args: {} },
        valueArg: 'mode',
      },
    ]
    if (slice.away !== null) {
      modeControls.push({
        kind: 'toggle',
        id: 'water-heater.away',
        label: heroPhrase('climate.waterHeater.label.else', 'Away'),
        on: slice.away,
        turnOn: action(
          'water-heater.away.on',
          heroPhrase('climate.waterHeater.turnOn.else', 'Away'),
          'house',
          'water-heater',
          'setAway',
          { on: true },
        ),
        turnOff: action(
          'water-heater.away.off',
          heroPhrase('climate.waterHeater.turnOff.else', 'Away'),
          'house',
          'water-heater',
          'setAway',
          { on: false },
        ),
      })
    }
    const rows: Draft<HeroRow>[] = [
      {
        id: 'climate-mode',
        icon: 'flame',
        status: label,
        controls: modeControls,
      },
      ...setpointRow(
        slice.targetTemp === null ? null : same(formatDegrees(slice.targetTemp)),
        range === null || slice.targetTemp === null
          ? null
          : setpointSlider(
              'water-heater.target',
              'water-heater',
              'setTargetTemp',
              'temp',
              slice.targetTemp,
              range,
            ),
      ),
    ]
    const level = levelWithin(slice.targetTemp, range)
    const heat = waterHeaterHeatOf(slice)
    return {
      reading: reading('climate-control', isOff ? 'off' : 'on'),
      tileState: {
        kind: 'water-heater',
        state: isOff ? 'off' : 'heating',
        ...(heat === undefined ? {} : { activity: heat }),
      },
      title: label,
      facts: status === null ? [] : [fact('climate', 'flame', status)],
      ...(slice.currentTemp === null
        ? {}
        : {
            tiles: {
              left: [
                tile(
                  'water',
                  heroPhrase('climate.waterHeater.tiles.left.water', 'Water'),
                  formatDegrees(slice.currentTemp),
                ),
              ],
            },
          }),
      scene: {
        ...(isOff ? {} : { mode: 'heat' as const }),
        ...(level === null ? {} : { level }),
      },
      ...(onMode === null
        ? {}
        : {
            ownPower: {
              source: 'climate-control' as const,
              on: !isOff,
              assumed: false,
              turnOn: action(
                'own-power.on',
                heroPhrase('climate.waterHeater.ownPower.turnOn.else', 'Turn on'),
                'power',
                'water-heater',
                'setOperationMode',
                { mode: onMode },
              ),
              turnOff: action(
                'own-power.off',
                heroPhrase('climate.waterHeater.ownPower.turnOff.else', 'Turn off'),
                'power-off',
                'water-heater',
                'setOperationMode',
                { mode: 'off' },
              ),
            },
          }),
      rows,
    }
  },
)

// ── heating-valve ──────────────────────────────────────────────────────────

const heatingValveContribution = contribution(
  'heating-valve',
  HeatingValveStatusSchema,
  (slice): HeroFragment => {
    const position = slice?.position ?? null
    if (position === null) return { reading: reading('sensor', 'unknown') }
    const shown = `${Math.round(position)}%`
    const text = same(shown)
    return {
      reading: reading('sensor', position > 0 ? 'running' : 'idle'),
      facts: [
        fact(
          'valve',
          'gauge',
          heroPhrase('climate.heatingValve.facts', 'Valve {text}', { text: text }),
        ),
      ],
      tiles: {
        right: [tile('valve', heroPhrase('climate.heatingValve.tiles.right', 'Valve'), shown)],
      },
      ...(position > 0
        ? {
            caption: heroPhrase('climate.heatingValve.caption', 'Heating · valve {text}', {
              text: text,
            }),
          }
        : {}),
      // Heat rises slower when the valve is nearly shut: the intensity follows the opening.
      scene: { level: position / 100 },
    }
  },
)

// ── sensors ────────────────────────────────────────────────────────────────

/** One reading fact plus its tile; a value that did not answer says nothing and the state stays unknown. */
function sensorFragment(
  value: number | string | null,
  id: Draft<HeroFact>['id'],
  icon: Draft<HeroFact>['icon'],
  label: HeroPhrase,
  text: string | HeroPhrase,
): HeroFragment {
  if (value === null) return { reading: reading('sensor', 'unknown') }
  return {
    reading: reading('sensor', 'on'),
    title: same(text),
    facts: [fact(id, icon, same(text))],
    tiles: { right: [tile(id, label, text)] },
  }
}

/** Above this a temperature reads high on a tile (the hot band of the measurement). */
export const TILE_TEMPERATURE_HIGH_C = HOT_ABOVE_C
/** Above this a temperature reads critical on a tile. Cold is never critical: a winter reading outdoors is normal. */
export const TILE_TEMPERATURE_CRITICAL_C = 40

function temperatureTileState(celsius: number | null): HeroFragment {
  if (celsius === null) return {}
  const state =
    celsius > TILE_TEMPERATURE_CRITICAL_C
      ? 'critical'
      : celsius > TILE_TEMPERATURE_HIGH_C
        ? 'high'
        : 'normal'
  return { tileState: { kind: 'sensor-measurement', state } }
}

const temperatureContribution = contribution(
  'temperature-sensor',
  TemperatureSensorStatusSchema,
  (slice) =>
    measured(
      {
        ...sensorFragment(
          slice?.temperature ?? null,
          'temperature',
          'thermometer',
          heroPhrase('climate.temperature', 'Temperature'),
          formatDegrees(slice?.temperature ?? 0),
        ),
        ...temperatureTileState(slice?.temperature ?? null),
      },
      slice?.temperature == null
        ? emptyMeasurement('temperature')
        : temperatureMeasurement(slice.temperature, slice.lastFetchedAt),
    ),
)

const humidityContribution = contribution('humidity-sensor', HumiditySensorStatusSchema, (slice) =>
  measured(
    sensorFragment(
      slice?.humidity ?? null,
      'humidity',
      'droplets',
      heroPhrase('climate.humidity', 'Humidity'),
      `${Math.round(slice?.humidity ?? 0)}%`,
    ),
    slice?.humidity == null
      ? emptyMeasurement('humidity')
      : humidityMeasurement(slice.humidity, slice.lastFetchedAt),
  ),
)

const pressureContribution = contribution('pressure-sensor', PressureSensorStatusSchema, (slice) =>
  sensorFragment(
    slice?.pressure ?? null,
    'pressure',
    'gauge',
    heroPhrase('climate.pressure', 'Pressure'),
    `${Math.round(slice?.pressure ?? 0)} hPa`,
  ),
)

const illuminanceContribution = contribution(
  'ambient-light-sensor',
  AmbientLightSensorStatusSchema,
  (slice) =>
    measured(
      sensorFragment(
        slice?.illuminance ?? null,
        'illuminance',
        'sun',
        heroPhrase('climate.illuminance', 'Light'),
        `${Math.round(slice?.illuminance ?? 0)} lx`,
      ),
      slice?.illuminance == null
        ? emptyMeasurement('illuminance')
        : illuminanceMeasurement(slice.illuminance, slice.lastFetchedAt),
    ),
)

const numericContribution = contribution(
  'numeric-sensor',
  NumericSensorStatusSchema,
  (slice, ctx) => {
    const unit = ctx.quantity == null ? undefined : baseUnitOf(ctx.quantity)
    return sensorFragment(
      slice?.value ?? null,
      'reading',
      'gauge',
      heroPhrase('climate.numeric', 'Value'),
      heroNumber(slice?.value ?? 0, 2, unit === undefined ? '' : ` ${unit}`),
    )
  },
)

const enumContribution = contribution('enum-sensor', EnumSensorStatusSchema, (slice) => {
  // A timestamp is not a state: it would read as an opaque string.
  if (slice === undefined || slice.value === '') {
    return measured({ reading: reading('sensor', 'unknown') }, emptyMeasurement('text'))
  }
  if (slice.timestamp === true) return { reading: reading('sensor', 'on') }
  return measured(
    sensorFragment(
      slice.value,
      'reading',
      'gauge',
      heroPhrase('climate.enum', 'State'),
      slice.value,
    ),
    textMeasurement(slice.value, slice.lastFetchedAt),
  )
})

interface AirPart {
  readonly id: string
  readonly label: string
  readonly value: string
}

/** The band an air-quality index falls in: the headline word and the tile state read the same one. */
function airQualityBand(aqi: number): 'good' | 'moderate' | 'poor' | 'unhealthy' {
  if (aqi <= 50) return 'good'
  if (aqi <= 100) return 'moderate'
  if (aqi <= 150) return 'poor'
  return 'unhealthy'
}

/** Index bands: the headline of an air-quality sensor is a word, not a number. */
function airQualityWord(aqi: number): HeroPhrase {
  switch (airQualityBand(aqi)) {
    case 'good':
      return heroPhrase('climate.airQuality.good', 'Good')
    case 'moderate':
      return heroPhrase('climate.airQuality.moderate', 'Moderate')
    case 'poor':
      return heroPhrase('climate.airQuality.poor', 'Poor')
    case 'unhealthy':
      return heroPhrase('climate.airQualityWord', 'Unhealthy')
  }
}

/** One measurement per PRESENT field; an absent field is no measurement, never a 0 (D393). */
function airQualityMeasurements(slice: AirQualitySensorStatus): Draft<HeroMeasurement>[] {
  const since = slice.lastFetchedAt
  return [
    ...(slice.aqi == null ? [] : [airQualityMeasurement('aqi', slice.aqi, since)]),
    ...(slice.co2 == null ? [] : [airQualityMeasurement('co2', slice.co2, since)]),
    ...(slice.pm25 == null ? [] : [airQualityMeasurement('pm25', slice.pm25, since)]),
    ...(slice.voc == null ? [] : [airQualityMeasurement('voc', slice.voc, since)]),
    ...(slice.pm10 == null ? [] : [airQualityMeasurement('pm10', slice.pm10, since)]),
  ]
}

const airQualityContribution = contribution(
  'air-quality-sensor',
  AirQualitySensorStatusSchema,
  (slice): HeroFragment => {
    if (slice === undefined) return { reading: reading('sensor', 'unknown') }
    const parts: AirPart[] = []
    if (slice.aqi !== undefined)
      parts.push({ id: 'aqi', label: 'AQI', value: String(Math.round(slice.aqi)) })
    if (slice.co2 !== undefined)
      parts.push({ id: 'co2', label: 'CO₂', value: `${Math.round(slice.co2)} ppm` })
    if (slice.pm25 !== undefined) {
      parts.push({ id: 'pm25', label: 'PM2.5', value: `${Math.round(slice.pm25)} µg/m³` })
    }
    if (slice.voc !== undefined)
      parts.push({ id: 'voc', label: 'VOC', value: `${Math.round(slice.voc)} ppb` })
    if (slice.pm10 !== undefined) {
      parts.push({ id: 'pm10', label: 'PM10', value: `${Math.round(slice.pm10)} µg/m³` })
    }
    if (parts.length === 0) return { reading: reading('sensor', 'unknown') }
    return {
      reading: reading('sensor', 'on'),
      ...(slice.aqi === undefined
        ? {}
        : {
            title: airQualityWord(slice.aqi),
            tileState: { kind: 'sensor-measurement' as const, state: airQualityBand(slice.aqi) },
          }),
      facts: parts.map((p) => fact('air-quality', 'wind', same(`${p.label} ${p.value}`))),
      tiles: {
        right: parts.slice(0, 2).map((p) => tile(p.id, heroValue(p.label), p.value)),
      },
      measurements: airQualityMeasurements(slice),
    }
  },
)

const carbonMonoxideContribution = contribution(
  'carbon-monoxide',
  CarbonMonoxideStatusSchema,
  (slice): HeroFragment => {
    if (slice === undefined) return { reading: reading('sensor', 'unknown') }
    return {
      reading: reading('sensor', slice.detected ? 'alert' : 'idle'),
      title: slice.detected
        ? heroPhrase('climate.carbonMonoxide.title.detected', 'CO detected')
        : heroPhrase('climate.carbonMonoxide.title.else', 'Air clear'),
      facts: [
        fact(
          'reading',
          slice.detected ? 'triangle-alert' : 'shield-check',
          slice.detected
            ? heroPhrase('climate.carbonMonoxide.facts.detected', 'CO detected')
            : heroPhrase('climate.carbonMonoxide.facts.else', 'Air clear'),
          slice.detected ? 'danger' : 'muted',
        ),
      ],
    }
  },
)

/** The climate family, in the order their fragments are merged (a valve's level outranks a setpoint's). */
export const CLIMATE_FAMILY_CONTRIBUTIONS: Readonly<Record<string, HeroContribution>> = {
  'heating-valve': heatingValveContribution,
  'climate-control': climateContribution,
  'water-heater': waterHeaterContribution,
  'temperature-sensor': temperatureContribution,
  'humidity-sensor': humidityContribution,
  'pressure-sensor': pressureContribution,
  'air-quality-sensor': airQualityContribution,
  'carbon-monoxide': carbonMonoxideContribution,
  'ambient-light-sensor': illuminanceContribution,
  'numeric-sensor': numericContribution,
  'enum-sensor': enumContribution,
}
