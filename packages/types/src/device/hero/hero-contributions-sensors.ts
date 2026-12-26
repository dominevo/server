/**
 * What the sensing caps add to a hero (D1023): the alarm sensors (smoke, flood,
 * gas, tamper, vibration), motion, presence, the doorbell, the generic binary
 * and meter, the weather station, a firmware update, an image and the two
 * caps a person acts on directly (a button, a control).
 *
 * A sensor's title is its READING ("Clear" / "Detected"), never a power word:
 * the generic On / Off belong to something that can be switched. A slice that
 * does not parse is "not answered" and reads `unknown`, never clear (D315/D393);
 * a measurement the device did not report is absent, never a zero (D393).
 */
import { BinaryStatusSchema } from '../../capabilities/binary.cap.js'
import { ControlStatusSchema, type ControlStatus } from '../../capabilities/control.cap.js'
import { DoorbellStatusSchema } from '../../capabilities/doorbell.cap.js'
import { FloodStatusSchema } from '../../capabilities/flood.cap.js'
import { GasStatusSchema } from '../../capabilities/gas.cap.js'
import { ImageStatusSchema } from '../../capabilities/image.cap.js'
import { MeterStatusSchema } from '../../capabilities/meter.cap.js'
import { MotionStatusSchema } from '../../capabilities/motion.cap.js'
import { PresenceStatusSchema } from '../../capabilities/presence.cap.js'
import { SmokeStatusSchema } from '../../capabilities/smoke.cap.js'
import { TamperStatusSchema } from '../../capabilities/tamper.cap.js'
import { UpdateStatusSchema } from '../../capabilities/update.cap.js'
import { VibrationStatusSchema } from '../../capabilities/vibration.cap.js'
import { WeatherStatusSchema } from '../../capabilities/weather.cap.js'
import {
  WeatherStationReadingsSchema,
  WeatherStationStatusSchema,
  type WeatherStationStatus,
} from '../../capabilities/weather-station.cap.js'
import { precisionOfField } from '../schema-fields.js'
import {
  action,
  asAction,
  contribution,
  elapsedText,
  fact,
  measured,
  reading,
  row,
  type HeroContribution,
} from './hero-contribution-kit.js'
import type { StateSource } from './hero-fragment.js'
import { emptyMeasurement, motionMeasurement } from './hero-measurement.js'
import type { HeroFact, HeroRow, HeroSideTile } from './hero-model.js'
import type { HeroState } from './hero-state.js'
import type { z } from 'zod'
import { type Draft, type HeroPhrase, heroNumber, heroPhrase, heroValue } from './hero-draft.js'

/** The recency of a transition as the top line's "since" fact; absent when never observed. */
function sinceFact(
  at: number | null,
  now: number,
  tone: Draft<HeroFact>['tone'] = 'muted',
): Draft<HeroFact>[] {
  if (at === null) return []
  const ago = elapsedText(at, now)
  return ago === null ? [] : [fact('since', 'clock', ago, tone)]
}

// ── the on/off-shaped sensors ──────────────────────────────────────────────

interface DetectionWords {
  readonly yes: HeroPhrase
  readonly no: HeroPhrase
}

interface DetectionSpec<S> {
  readonly cap: string
  readonly source: StateSource
  readonly schema: z.ZodType<S>
  readonly words: DetectionWords
  /** What the "yes" reading is: a tripped alarm is `alert`, a plain detection `on`. */
  readonly yesState: HeroState
  readonly flag: (slice: S) => boolean
  /** Ms epoch of the last transition; `0` / `null` = never observed. */
  readonly changedAt: (slice: S) => number | null
}

function detection<S>(spec: DetectionSpec<S>): HeroContribution {
  return contribution(spec.cap, spec.schema, (slice, ctx) => {
    if (slice === undefined) return { reading: reading(spec.source, 'unknown') }
    const tripped = spec.flag(slice)
    const changed = spec.changedAt(slice)
    return {
      reading: reading(
        spec.source,
        tripped ? spec.yesState : 'idle',
        false,
        tripped ? spec.words.yes : spec.words.no,
      ),
      facts: sinceFact(changed === 0 ? null : changed, ctx.now, tripped ? 'danger' : 'muted'),
    }
  })
}

const detected = {
  yes: heroPhrase('sensors.detected.yes', 'Detected'),
  no: heroPhrase('sensors.detected.no', 'Clear'),
}

const smokeContribution = detection({
  cap: 'smoke',
  source: 'smoke',
  schema: SmokeStatusSchema,
  words: {
    yes: heroPhrase('sensors.smoke.words.yes', 'Smoke detected'),
    no: heroPhrase('sensors.smoke.words.no', 'Clear'),
  },
  yesState: 'alert',
  flag: (s) => s.detected,
  changedAt: (s) => s.lastChangedAt,
})

const floodContribution = detection({
  cap: 'flood',
  source: 'flood',
  schema: FloodStatusSchema,
  words: {
    yes: heroPhrase('sensors.flood.words.yes', 'Leak detected'),
    no: heroPhrase('sensors.flood.words.no', 'Dry'),
  },
  yesState: 'alert',
  flag: (s) => s.flooded,
  changedAt: (s) => s.lastChangedAt,
})

const gasContribution = detection({
  cap: 'gas',
  source: 'gas',
  schema: GasStatusSchema,
  words: {
    yes: heroPhrase('sensors.gas.words.yes', 'Gas detected'),
    no: heroPhrase('sensors.gas.words.no', 'Clear'),
  },
  yesState: 'alert',
  flag: (s) => s.detected,
  changedAt: (s) => s.lastChangedAt,
})

const tamperContribution = detection({
  cap: 'tamper',
  source: 'tamper',
  schema: TamperStatusSchema,
  words: {
    yes: heroPhrase('sensors.tamper.words.yes', 'Tampered'),
    no: heroPhrase('sensors.tamper.words.no', 'Secure'),
  },
  yesState: 'alert',
  flag: (s) => s.tampered,
  changedAt: (s) => s.lastChangedAt,
})

const vibrationContribution = detection({
  cap: 'vibration',
  source: 'vibration',
  schema: VibrationStatusSchema,
  words: {
    yes: heroPhrase('sensors.vibration.words.yes', 'Vibration'),
    no: heroPhrase('sensors.vibration.words.no', 'Still'),
  },
  yesState: 'on',
  flag: (s) => s.detected,
  changedAt: (s) => s.lastChangedAt,
})

const binaryContribution = detection({
  cap: 'binary',
  source: 'binary',
  schema: BinaryStatusSchema,
  words: {
    yes: heroPhrase('sensors.binary.words.yes', 'Active'),
    no: heroPhrase('sensors.binary.words.no', 'Inactive'),
  },
  yesState: 'on',
  flag: (s) => s.on,
  changedAt: (s) => s.lastChangedAt,
})

const motionContribution = contribution('motion', MotionStatusSchema, (slice, ctx) => {
  if (slice === undefined) {
    return measured({ reading: reading('motion', 'unknown') }, emptyMeasurement('motion'))
  }
  const last = slice.lastDetectedAt
  const ago = last === null ? null : elapsedText(last, ctx.now)
  return measured(
    {
      reading: reading(
        'motion',
        slice.detected ? 'on' : 'idle',
        false,
        slice.detected ? detected.yes : heroPhrase('sensors.motion.reading.else', 'Clear'),
      ),
      ...(ago === null
        ? {}
        : {
            facts: [
              fact(
                'since',
                'clock',
                heroPhrase('sensors.motion.facts.else', 'Last motion {ago}', { ago: ago }),
                slice.detected ? 'primary' : 'muted',
              ),
            ],
          }),
    },
    motionMeasurement(slice.detected, last),
  )
})

// ── presence ───────────────────────────────────────────────────────────────

const presenceContribution = contribution('presence', PresenceStatusSchema, (slice, ctx) => {
  if (slice === undefined) return { reading: reading('presence', 'unknown') }
  const zone = slice.state
  const home = zone === 'home'
  const away = zone === 'not_home'
  const title = home
    ? heroPhrase('sensors.presence.title.home', 'Home')
    : away
      ? heroPhrase('sensors.presence.title.away', 'Away')
      : heroValue(zone)
  const facts: Draft<HeroFact>[] = []
  if (slice.location !== null && slice.location !== '')
    facts.push(fact('reading', 'map-pin', heroValue(slice.location)))
  facts.push(...sinceFact(slice.lastChangedAt === 0 ? null : slice.lastChangedAt, ctx.now))
  return {
    reading: reading('presence', away ? 'off' : 'on', false, title),
    facts,
  }
})

// ── doorbell ───────────────────────────────────────────────────────────────

/** A ring this recent still reads as "ringing". */
const RINGING_MS = 30_000

const doorbellContribution = contribution('doorbell', DoorbellStatusSchema, (slice, ctx) => {
  if (slice === undefined) return { reading: reading('doorbell', 'unknown') }
  const last = slice.lastPressedAt
  const ago = last === null ? null : elapsedText(last, ctx.now)
  const ringing = last !== null && ctx.now >= last && ctx.now - last < RINGING_MS
  const title: HeroPhrase = ringing
    ? heroPhrase('sensors.doorbell.title.ringing', 'Ringing')
    : ago === null
      ? heroPhrase('sensors.doorbell.title.ago', 'No ring yet')
      : heroPhrase('sensors.doorbell.title.else', 'Last ring {ago}', { ago: ago })
  const count = slice.pressCountSinceStart
  return {
    // A camera that also reports motion keeps motion's words; the ring is then a fact.
    ...(ctx.caps.includes('motion') && !ringing
      ? {}
      : {
          reading: reading('doorbell', ringing ? 'on' : 'idle', false, title),
        }),
    facts: [
      ...(ctx.caps.includes('motion') && !ringing ? [fact('event', 'bell', title)] : []),
      ...(count > 0
        ? [
            fact(
              'event',
              'bell-ring',
              count === 1
                ? heroPhrase('sensors.doorbell.rings.one', '{count} ring', { count: String(count) })
                : heroPhrase('sensors.doorbell.rings.other', '{count} rings', {
                    count: String(count),
                  }),
            ),
          ]
        : []),
    ],
  }
})

// ── meter ──────────────────────────────────────────────────────────────────

const number = (n: number, unit = ''): HeroPhrase => heroNumber(n, 2, unit)

const meterContribution = contribution('meter', MeterStatusSchema, (slice, ctx) => {
  // A gap (null) is "no reading", never zero.
  if (slice === undefined || slice.value === null) return { reading: reading('meter', 'unknown') }
  const value = number(slice.value)
  return {
    reading: reading('meter', 'idle', false, heroValue(value)),
    facts: sinceFact(slice.lastFetchedAt === 0 ? null : slice.lastFetchedAt, ctx.now),
  }
})

// ── weather ────────────────────────────────────────────────────────────────

const CONDITION_WORDS: Readonly<Record<string, HeroPhrase>> = {
  sunny: heroPhrase('sensors.conditionWords.sunny', 'Sunny'),
  'clear-night': heroPhrase('sensors.conditionWords.clearNight', 'Clear night'),
  cloudy: heroPhrase('sensors.conditionWords.cloudy', 'Cloudy'),
  partlycloudy: heroPhrase('sensors.conditionWords.partlycloudy', 'Partly cloudy'),
  rainy: heroPhrase('sensors.conditionWords.rainy', 'Rain'),
  pouring: heroPhrase('sensors.conditionWords.pouring', 'Heavy rain'),
  snowy: heroPhrase('sensors.conditionWords.snowy', 'Snow'),
  'snowy-rainy': heroPhrase('sensors.conditionWords.snowyRainy', 'Sleet'),
  fog: heroPhrase('sensors.conditionWords.fog', 'Fog'),
  windy: heroPhrase('sensors.conditionWords.windy', 'Windy'),
  'windy-variant': heroPhrase('sensors.conditionWords.windyVariant', 'Windy'),
  lightning: heroPhrase('sensors.conditionWords.lightning', 'Thunderstorm'),
  'lightning-rainy': heroPhrase('sensors.conditionWords.lightningRainy', 'Thunderstorm'),
  hail: heroPhrase('sensors.conditionWords.hail', 'Hail'),
  exceptional: heroPhrase('sensors.conditionWords.exceptional', 'Exceptional'),
}

const weatherContribution = contribution('weather', WeatherStatusSchema, (slice, ctx) => {
  if (slice === undefined) return { reading: reading('weather', 'unknown') }
  const { condition, temperature, humidity, pressure, windSpeed } = slice
  const celsius = temperature === null ? null : number(temperature, '°C')
  const word = condition === null ? null : (CONDITION_WORDS[condition] ?? heroValue(condition))
  const title: HeroPhrase | null = word ?? (celsius === null ? null : celsius)
  if (title === null) return { reading: reading('weather', 'unknown') }
  const facts: Draft<HeroFact>[] = []
  if (celsius !== null && word !== null)
    facts.push(fact('reading', 'thermometer', celsius, 'primary'))
  if (humidity !== null)
    facts.push(fact('reading', 'droplets', heroValue(`${Math.round(humidity)}%`)))
  if (windSpeed !== null) facts.push(fact('reading', 'wind', number(windSpeed, ' m/s')))
  if (pressure !== null)
    facts.push(fact('reading', 'gauge', heroValue(`${Math.round(pressure)} hPa`)))
  facts.push(...sinceFact(slice.lastFetchedAt === 0 ? null : slice.lastFetchedAt, ctx.now))
  const left: Draft<HeroSideTile>[] = []
  if (humidity !== null)
    left.push({
      id: 'humidity',
      label: heroPhrase('sensors.weather.left.humidity', 'Humidity'),
      value: heroValue(`${Math.round(humidity)}%`),
    })
  if (pressure !== null)
    left.push({
      id: 'pressure',
      label: heroPhrase('sensors.weather.left.pressure', 'Pressure'),
      value: heroValue(`${Math.round(pressure)} hPa`),
    })
  const right: Draft<HeroSideTile>[] =
    windSpeed === null
      ? []
      : [
          {
            id: 'wind',
            label: heroPhrase('sensors.weather.right.label.else', 'Wind'),
            value: number(windSpeed, ' m/s'),
          },
        ]
  return {
    reading: reading('weather', 'on', false, title),
    facts,
    tiles: { left, right },
  }
})

// ── update ─────────────────────────────────────────────────────────────────

// Read-only on purpose: `update` is a singleton cap and `installUpdate` names no device
// (update.cap.ts), so an action on this hero could not say which device to update.

const updateContribution = contribution('update', UpdateStatusSchema, (slice) => {
  if (slice === undefined) return { reading: reading('update', 'unknown') }
  const { currentVersion, availableVersion, inProgress } = slice
  const pending =
    availableVersion !== null && availableVersion !== '' && availableVersion !== currentVersion
  if (!pending && currentVersion === null && !inProgress)
    return { reading: reading('update', 'unknown') }
  const state: HeroState = inProgress ? 'running' : pending ? 'standby' : 'idle'
  const title: HeroPhrase = inProgress
    ? heroPhrase('sensors.update.title.inProgress', 'Updating')
    : pending
      ? heroPhrase('sensors.update.title.pending', 'Update available')
      : heroPhrase('sensors.update.title.else', 'Up to date')
  const versions =
    currentVersion === null
      ? pending
        ? heroValue(`${availableVersion}`)
        : null
      : pending
        ? heroValue(`${currentVersion} → ${availableVersion}`)
        : heroPhrase('sensors.update.versions.else', 'Version {currentVersion}', {
            currentVersion: String(currentVersion),
          })
  return {
    reading: reading('update', state, false, title),
    facts:
      versions === null
        ? []
        : [fact('reading', 'download', versions, pending ? 'warning' : 'muted')],
    rows: [row('update', 'download', versions, [])],
  }
})

// ── image ──────────────────────────────────────────────────────────────────

const imageContribution = contribution('image', ImageStatusSchema, (slice, ctx) => {
  if (slice === undefined) return { reading: reading('image', 'unknown') }
  if (slice.url === null)
    return {
      reading: reading(
        'image',
        'idle',
        false,
        heroPhrase('sensors.image.reading.url', 'No image yet'),
      ),
    }
  const ago = slice.lastUpdated === null ? null : elapsedText(slice.lastUpdated, ctx.now)
  const title =
    ago === null
      ? heroPhrase('sensors.image.title.ago', 'Image')
      : heroPhrase('sensors.image.title.else', 'Updated {ago}', { ago: ago })
  return {
    reading: reading('image', 'on', false, title),
    artworkUrl: slice.url,
  }
})

// ── button ─────────────────────────────────────────────────────────────────

/** A button has no state to read: it is always ready, so it is never `unknown`. */
const buttonContribution: HeroContribution = {
  cap: 'button',
  contribute: () => ({
    reading: reading(
      'button',
      'idle',
      false,
      heroPhrase('sensors.button.contribute.reading', 'Ready'),
    ),
    tileState: { kind: 'action', state: 'ready' },
    rows: [
      row('button', 'pointer', null, [
        asAction(
          action(
            'button.press',
            heroPhrase('sensors.button.contribute.rows', 'Press'),
            'pointer',
            'button',
            'press',
            {},
            'primary',
            'press',
          ),
        ),
      ]),
    ],
  }),
}

// ── control ────────────────────────────────────────────────────────────────

const controlContribution = contribution('control', ControlStatusSchema, (slice, ctx) => {
  if (slice === undefined) return { reading: reading('control', 'unknown') }
  const text = typeof slice.value === 'number' ? number(slice.value) : slice.value
  return {
    reading: reading('control', 'on', false, heroValue(text)),
    facts: sinceFact(slice.lastChangedAt === 0 ? null : slice.lastChangedAt, ctx.now),
    rows: controlRows(slice),
  }
})

const CONTROL_LABEL = heroPhrase('sensors.controlLabel', 'Value')

/**
 * A number with known bounds is a slider, one without a number field, a choice a picker,
 * free text a text field; a date stays read-only.
 */
function controlRows(slice: ControlStatus): Draft<HeroRow>[] {
  if (slice.kind === 'numeric' && typeof slice.value === 'number') {
    if (slice.min === undefined || slice.max === undefined) {
      return [
        row('control', 'sliders-horizontal', null, [
          {
            kind: 'number',
            id: 'control.value',
            label: CONTROL_LABEL,
            value: slice.value,
            step: slice.step ?? null,
            unit: '',
            call: { cap: 'control', method: 'setValue', args: { control: { kind: 'numeric' } } },
            valueArg: 'control.value',
          },
        ]),
      ]
    }
    return [
      row('control', 'sliders-horizontal', null, [
        {
          kind: 'slider',
          id: 'control.value',
          label: CONTROL_LABEL,
          value: slice.value,
          min: slice.min,
          max: slice.max,
          step: slice.step ?? 1,
          unit: '',
          call: { cap: 'control', method: 'setValue', args: { control: { kind: 'numeric' } } },
          valueArg: 'control.value',
        },
      ]),
    ]
  }
  if (slice.kind === 'select' && typeof slice.value === 'string') {
    return [
      row('control', 'sliders-horizontal', null, [
        {
          kind: 'picker',
          id: 'control.value',
          label: CONTROL_LABEL,
          current: slice.value,
          options: slice.options,
          call: { cap: 'control', method: 'setValue', args: { control: { kind: 'select' } } },
          valueArg: 'control.value',
        },
      ]),
    ]
  }
  if (slice.kind === 'text') {
    return [
      row('control', 'sliders-horizontal', null, [
        {
          kind: 'text',
          id: 'control.value',
          label: CONTROL_LABEL,
          value: typeof slice.value === 'string' ? slice.value : null,
          call: { cap: 'control', method: 'setValue', args: { control: { kind: 'text' } } },
          valueArg: 'control.value',
        },
      ]),
    ]
  }
  return []
}

const STATION_CELSIUS_PRECISION = precisionOfField(WeatherStationReadingsSchema.shape.temperature)

/** Never more decimals than the cap declares, like the row of the same reading in the detail. */
const stationCelsius = (temperature: number): HeroPhrase =>
  number(Number(temperature.toFixed(STATION_CELSIUS_PRECISION)), '°C')

/**
 * The three readings a station's card has room for. The detail of the device lists every reading by
 * name instead (`detail-readings.ts`) and leaves these out.
 */
export function weatherStationFacts(slice: WeatherStationStatus): Draft<HeroFact>[] {
  if (slice.temperature === null) return []
  const facts: Draft<HeroFact>[] = [
    fact('reading', 'thermometer', stationCelsius(slice.temperature), 'primary'),
  ]
  if (slice.humidity !== null) {
    facts.push(fact('reading', 'droplets', heroValue(`${Math.round(slice.humidity)}%`)))
  }
  if (slice.windSpeed !== null) {
    facts.push(fact('reading', 'wind', number(slice.windSpeed, ' m/s')))
  }
  return facts
}

const weatherStationContribution = contribution(
  'weather-station',
  WeatherStationStatusSchema,
  (slice) => {
    if (slice === undefined || slice.temperature === null) {
      return { reading: reading('weather', 'unknown') }
    }
    return {
      reading: reading('weather', 'on', false, stationCelsius(slice.temperature)),
      facts: weatherStationFacts(slice),
    }
  },
)

export const SENSORS_FAMILY_CONTRIBUTIONS: Readonly<Record<string, HeroContribution>> = {
  smoke: smokeContribution,
  flood: floodContribution,
  gas: gasContribution,
  tamper: tamperContribution,
  vibration: vibrationContribution,
  binary: binaryContribution,
  motion: motionContribution,
  presence: presenceContribution,
  doorbell: doorbellContribution,
  meter: meterContribution,
  weather: weatherContribution,
  'weather-station': weatherStationContribution,
  update: updateContribution,
  image: imageContribution,
  button: buttonContribution,
  control: controlContribution,
}
