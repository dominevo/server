/**
 * What the household-device caps add to a hero (D1023): a fan, a robot vacuum,
 * a robot mower, a pet feeder, a pet fountain and its pump cycle. Typed against
 * each cap's own status schema; a slice that does not parse is "not answered"
 * (`unknown`, never `off`, D315/D393). A measurement the device did not report
 * is absent from the facts, never a zero (D393).
 */
import {
  FAN_OSCILLATION_AXES,
  FanControlStatusSchema,
  type FanOscillationAxis,
  type FanOscillationAxisName,
} from '../../capabilities/fan-control.cap.js'
import {
  LawnMowerControlStatusSchema,
  type LawnMowerActivity,
} from '../../capabilities/lawn-mower-control.cap.js'
import {
  PET_FEEDER_MANUAL_FEED_MIN,
  PetFeederStatusSchema,
  type PetFeederStatus,
} from '../../capabilities/pet-feeder.cap.js'
import { PetFountainStatusSchema } from '../../capabilities/pet-fountain.cap.js'
import { PumpCycleStatusSchema } from '../../capabilities/pump-cycle.cap.js'
import {
  VacuumControlStatusSchema,
  type VacuumState,
} from '../../capabilities/vacuum-control.cap.js'
import { WorkloadStatusSchema, type WorkloadState } from '../../capabilities/workload.cap.js'
import { DeviceFeature } from '../device-type.js'
import { petFaultOf } from '../pet-fault.js'
import type { VocabIcon } from './cap-vocabulary-icon.js'
import {
  action,
  asAction,
  contribution,
  fact,
  joinText,
  reading,
  row,
  type HeroContribution,
} from './hero-contribution-kit.js'
import type { HeroContext } from './hero-fragment.js'
import { oscillationControlsOf } from './fan-oscillation.js'
import { humanizeId } from '../../i18n/humanize-id.js'
import type { HeroArgs, HeroControl, HeroFact, HeroOscillationAxis, HeroRow } from './hero-model.js'
import type { HeroState } from './hero-state.js'
import {
  type Draft,
  type HeroPhrase,
  NOT_REPORTED_PHRASE,
  heroPhrase,
  heroValue,
} from './hero-draft.js'
const has = (ctx: HeroContext, f: DeviceFeature): boolean => ctx.features.includes(f)
const unknownText = NOT_REPORTED_PHRASE
const pct = (n: number): HeroPhrase => heroValue(`${Math.round(n)}%`)
const unit = (n: number): number => Math.min(1, Math.max(0, n / 100))

interface StateWords {
  readonly state: HeroState
  readonly title: HeroPhrase
}

/** Battery as a fact, unless the device is also bound to the `battery` cap (it already says so). */
function ownBattery(level: number | null, ctx: HeroContext): Draft<HeroFact>[] {
  if (level === null || ctx.caps.includes('battery')) return []
  const tone = level <= 20 ? 'danger' : level <= 40 ? 'warning' : 'success'
  const text = heroPhrase('devices.ownBattery.text', 'Battery {level}%', {
    level: String(Math.round(level)),
  })
  return [fact('battery', 'battery', text, tone)]
}

// ── fan-control ────────────────────────────────────────────────────────────

const AXIS_LABELS: Readonly<Record<FanOscillationAxisName, HeroPhrase>> = {
  horizontal: heroPhrase('devices.fan.axis.horizontal', 'Horizontal'),
  vertical: heroPhrase('devices.fan.axis.vertical', 'Vertical'),
}

/** An axis that reports none of its switch, sweep or angle is not there (a link of nothing). */
function axisPresent(a: FanOscillationAxis | null | undefined): a is FanOscillationAxis {
  return a != null && (a.oscillating !== null || a.angle !== null || a.sweepFrom !== null)
}

function oscillationAxesOf(
  axes: { readonly [K in FanOscillationAxisName]: FanOscillationAxis | null } | undefined,
): Draft<HeroOscillationAxis>[] {
  if (axes === undefined) return []
  return FAN_OSCILLATION_AXES.flatMap((name) => {
    const a = axes[name]
    if (!axisPresent(a)) return []
    const { spanOptions, spans, from, to, fixed } = oscillationControlsOf(a)
    return [
      {
        axis: name,
        label: AXIS_LABELS[name],
        icon: name === 'horizontal' ? 'move-horizontal' : 'move-vertical',
        oscillating: a.oscillating,
        sweepFrom: a.sweepFrom,
        sweepTo: a.sweepTo,
        angle: a.angle,
        min: a.min,
        max: a.max,
        step: a.step,
        minSpan: a.minSpan,
        spanOptions,
        spans,
        from,
        to,
        fixed,
      },
    ]
  })
}

const fanContribution = contribution('fan-control', FanControlStatusSchema, (slice, ctx) => {
  const speed = slice?.speed ?? null
  const state: HeroState = speed === null ? 'unknown' : speed > 0 ? 'running' : 'off'
  const controls: Draft<HeroControl>[] = []
  if (speed !== null || has(ctx, DeviceFeature.FanSpeed)) {
    controls.push({
      kind: 'slider',
      id: 'fan.speed',
      label: heroPhrase('devices.fan.speedControl.label', 'Speed'),
      value: speed,
      min: 0,
      max: 100,
      step: slice?.percentageStep ?? 1,
      unit: '%',
      call: { cap: 'fan-control', method: 'setPercentage', args: {} },
      valueArg: 'speed',
    })
  }
  if (slice !== undefined && slice.availablePresets.length > 0) {
    controls.push({
      kind: 'picker',
      id: 'fan.preset',
      label: heroPhrase('devices.fan.modeControl.label', 'Mode'),
      current: slice.preset === '' ? null : slice.preset,
      options: [...slice.availablePresets],
      call: { cap: 'fan-control', method: 'setPreset', args: {} },
      valueArg: 'preset',
    })
  }
  if (slice?.oscillating != null || has(ctx, DeviceFeature.FanOscillating)) {
    controls.push({
      kind: 'toggle',
      id: 'fan.oscillating',
      label: heroPhrase('devices.fan.oscillationControl.label', 'Oscillate'),
      on: slice?.oscillating ?? null,
      turnOn: action(
        'fan.oscillate.on',
        heroPhrase('devices.fan.turnOn.else', 'Oscillate'),
        'refresh-cw',
        'fan-control',
        'setOscillating',
        { oscillating: true },
      ),
      turnOff: action(
        'fan.oscillate.off',
        heroPhrase('devices.fan.turnOff.else', 'Hold still'),
        'square',
        'fan-control',
        'setOscillating',
        { oscillating: false },
      ),
    })
  }
  if (slice?.direction != null || has(ctx, DeviceFeature.FanDirection)) {
    controls.push({
      kind: 'picker',
      id: 'fan.direction',
      label: heroPhrase('devices.fan.directionControl.label', 'Direction'),
      current: slice?.direction ?? null,
      options: ['forward', 'reverse'],
      call: { cap: 'fan-control', method: 'setDirection', args: {} },
      valueArg: 'direction',
    })
  }
  // Every command of a fan is optional: no control for one its provider does not implement.
  const offered = controls.filter((c) => {
    const call = c.kind === 'action' ? c.action.call : c.kind === 'toggle' ? c.turnOn.call : c.call
    return ctx.implementedMethods?.[call.cap]?.includes(call.method) ?? true
  })
  const oscillation = oscillationAxesOf(slice?.oscillationAxes)
  const speedText = speed === null ? null : pct(speed)
  const preset = slice?.preset ?? ''
  const status =
    speed === null
      ? unknownText
      : joinText([
          speed === 0
            ? heroPhrase('devices.fan.status.speed', 'Off')
            : heroPhrase('devices.fan.status.else', 'Speed {speed}%', { speed: String(speed) }),
          preset === '' ? null : heroValue(humanizeId(preset)),
        ])
  return {
    reading: reading('fan-control', state),
    rows: [{ id: 'fan', icon: 'fan', status, controls: offered }],
    ...(oscillation.length === 0 ? {} : { oscillation }),
    ...(speedText === null
      ? {}
      : {
          facts: [fact('speed', 'fan', speedText, speed === 0 ? 'muted' : 'primary')],
          tiles: {
            ...(slice?.oscillating == null
              ? {}
              : {
                  left: [
                    {
                      id: 'fan.oscillation',
                      label: heroPhrase('devices.fan.tiles.left.label.else', 'Oscillation'),
                      value: slice.oscillating
                        ? heroPhrase('devices.fan.tiles.left.value.oscillating', 'Yes')
                        : heroPhrase('devices.fan.tiles.left.value.else', 'No'),
                    },
                  ],
                }),
            ...(preset === ''
              ? {}
              : {
                  right: [
                    {
                      id: 'fan.preset',
                      label: heroPhrase('devices.fan.tiles.right.label.else', 'Mode'),
                      value: heroValue(humanizeId(preset)),
                    },
                  ],
                }),
          },
          scene: { level: unit(speed ?? 0) },
        }),
  }
})

// ── vacuum-control ─────────────────────────────────────────────────────────

const VACUUM_WORDS: Readonly<Record<VacuumState, StateWords>> = {
  idle: { state: 'idle', title: heroPhrase('devices.vacuumWords.idle.title', 'Idle') },
  cleaning: {
    state: 'running',
    title: heroPhrase('devices.vacuumWords.cleaning.title', 'Cleaning'),
  },
  paused: { state: 'standby', title: heroPhrase('devices.vacuumWords.paused.title', 'Paused') },
  returning: {
    state: 'running',
    title: heroPhrase('devices.vacuumWords.returning.title', 'Returning to base'),
  },
  docked: { state: 'idle', title: heroPhrase('devices.vacuumWords.docked.title', 'Docked') },
  drying: { state: 'running', title: heroPhrase('devices.vacuumWords.drying.title', 'Drying') },
  error: { state: 'alert', title: heroPhrase('devices.vacuumWords.error.title', 'Error') },
}

function robotAction(
  cap: string,
  prefix: string,
  id: string,
  label: HeroPhrase,
  icon: VocabIcon,
  method: string,
  primary = false,
): Draft<HeroControl> {
  return asAction(
    action(`${prefix}.${id}`, label, icon, cap, method, {}, primary ? 'primary' : 'normal'),
  )
}

/**
 * The controls whose command the bound provider implements: a command nobody answers is never
 * offered. A binding that does not say (an older worker, a wrapper) keeps them all.
 */
function implementedOnly(
  controls: readonly Draft<HeroControl>[],
  ctx: HeroContext,
): Draft<HeroControl>[] {
  return controls.filter((c) => {
    const call = c.kind === 'action' ? c.action.call : c.kind === 'picker' ? c.call : null
    if (call === null) return true
    return ctx.implementedMethods?.[call.cap]?.includes(call.method) ?? true
  })
}

const vac = (
  id: string,
  label: HeroPhrase,
  icon: VocabIcon,
  method: string,
  primary = false,
): Draft<HeroControl> => robotAction('vacuum-control', 'vacuum', id, label, icon, method, primary)

function vacuumControls(state: VacuumState | null): Draft<HeroControl>[] {
  const start = (primary: boolean) =>
    vac('start', heroPhrase('devices.vacuum.start', 'Start'), 'play', 'start', primary)
  const resume = vac('resume', heroPhrase('devices.vacuum.resume', 'Resume'), 'play', 'start', true)
  const pause = (primary: boolean) =>
    vac('pause', heroPhrase('devices.vacuum.pause', 'Pause'), 'pause', 'pause', primary)
  const base = vac(
    'base',
    heroPhrase('devices.vacuum.returnToBase', 'Return to base'),
    'house',
    'returnToBase',
  )
  const stop = vac('stop', heroPhrase('devices.vacuum.stop', 'Stop'), 'square', 'stop')
  switch (state) {
    case 'cleaning':
      return [pause(true), stop, base]
    case 'paused':
      return [resume, stop, base]
    case 'returning':
      return [pause(false), stop]
    case 'drying':
      return [stop]
    case 'idle':
      return [start(true), base]
    case 'docked':
      return [start(true)]
    case 'error':
      return [start(true), base]
    case null:
      // Nothing is known: every declared action is offered, none is guessed.
      return [start(false), pause(false), base]
  }
}

const VACUUM_TILE_STATE: Readonly<Record<VacuumState, string>> = {
  idle: 'docked',
  cleaning: 'active',
  paused: 'paused',
  returning: 'returning',
  docked: 'docked',
  drying: 'returning',
  error: 'error',
}

const MOWER_TILE_STATE: Readonly<Record<LawnMowerActivity, string>> = {
  idle: 'docked',
  mowing: 'active',
  paused: 'paused',
  docked: 'docked',
  error: 'error',
}

const vacuumContribution = contribution(
  'vacuum-control',
  VacuumControlStatusSchema,
  (slice, ctx) => {
    const state = slice?.state ?? null
    const words = state === null ? null : VACUUM_WORDS[state]
    const title =
      state === 'error' && slice?.errorLabel ? heroValue(slice.errorLabel) : words?.title
    const controls = vacuumControls(state)
    const suctionControls: Draft<HeroControl>[] = []
    if (slice !== undefined && slice.availableFanSpeeds.length > 0) {
      suctionControls.push({
        kind: 'picker',
        id: 'vacuum.suction',
        label: heroPhrase('devices.vacuum.label.else', 'Suction'),
        current: slice.fanSpeed,
        options: [...slice.availableFanSpeeds],
        call: { cap: 'vacuum-control', method: 'setFanSpeed', args: {} },
        valueArg: 'speed',
      })
    }
    if (state !== null)
      controls.push(
        vac('locate', heroPhrase('devices.vacuum.locate', 'Locate'), 'map-pin', 'locate'),
      )
    const progress = state === 'cleaning' ? (slice?.progress ?? null) : null
    const suction =
      slice?.fanSpeed == null || slice.fanSpeed === ''
        ? []
        : [
            {
              id: 'vacuum.suction',
              label: heroPhrase('devices.vacuum.suction.label.else', 'Suction'),
              value: heroValue(slice.fanSpeed),
            },
          ]
    const suctionOffered = implementedOnly(suctionControls, ctx)
    const suctionRows: readonly Draft<HeroRow>[] =
      suctionOffered.length === 0
        ? []
        : [{ id: 'vacuum-suction', icon: 'bot', status: null, controls: suctionOffered }]
    const vacuumRows: readonly Draft<HeroRow>[] = [
      {
        id: 'vacuum',
        icon: 'bot',
        status: title ?? unknownText,
        controls: implementedOnly(controls, ctx),
      },
      ...suctionRows,
    ]
    return {
      reading: reading('vacuum-control', words?.state ?? 'unknown', false, title),
      ...(state === null ? {} : { tileState: { kind: 'vacuum', state: VACUUM_TILE_STATE[state] } }),
      rows: vacuumRows,
      facts: [
        ...ownBattery(slice?.batteryLevel ?? null, ctx),
        ...(progress === null ? [] : [fact('progress', 'activity', pct(progress), 'primary')]),
      ],
      ...(suction.length === 0 && progress === null
        ? {}
        : {
            tiles: {
              right: [
                ...suction,
                ...(progress === null
                  ? []
                  : [
                      {
                        id: 'progress',
                        label: heroPhrase('devices.vacuum.tiles.right.label.else', 'Progress'),
                        value: pct(progress),
                      },
                    ]),
              ],
            },
          }),
      ...(progress === null ? {} : { scene: { level: unit(progress) } }),
    }
  },
)

// ── lawn-mower-control ─────────────────────────────────────────────────────

const MOWER_WORDS: Readonly<Record<LawnMowerActivity, StateWords>> = {
  idle: { state: 'idle', title: heroPhrase('devices.mowerWords.idle.title', 'Idle') },
  mowing: { state: 'running', title: heroPhrase('devices.mowerWords.mowing.title', 'Mowing') },
  paused: { state: 'standby', title: heroPhrase('devices.mowerWords.paused.title', 'Paused') },
  docked: { state: 'idle', title: heroPhrase('devices.mowerWords.docked.title', 'Docked') },
  error: { state: 'alert', title: heroPhrase('devices.mowerWords.error.title', 'Error') },
}

const mow = (
  id: string,
  label: HeroPhrase,
  icon: VocabIcon,
  method: string,
  primary = false,
): Draft<HeroControl> =>
  robotAction('lawn-mower-control', 'mower', id, label, icon, method, primary)

function mowerControls(activity: LawnMowerActivity | null): Draft<HeroControl>[] {
  const start = (primary: boolean) =>
    mow('start', heroPhrase('devices.mower.start', 'Start mowing'), 'play', 'startMowing', primary)
  const pause = (primary: boolean) =>
    mow('pause', heroPhrase('devices.mower.pause', 'Pause'), 'pause', 'pause', primary)
  const dock = mow(
    'dock',
    heroPhrase('devices.mower.returnToBase', 'Return to base'),
    'house',
    'dock',
  )
  switch (activity) {
    case 'mowing':
      return [pause(true), dock]
    case 'paused':
      return [
        mow('resume', heroPhrase('devices.mower.resume', 'Resume'), 'play', 'startMowing', true),
        dock,
      ]
    case 'idle':
      return [start(true), dock]
    case 'docked':
      return [start(true)]
    case 'error':
      return [start(true), dock]
    case null:
      return [start(false), pause(false), dock]
  }
}

const mowerContribution = contribution(
  'lawn-mower-control',
  LawnMowerControlStatusSchema,
  (slice, ctx) => {
    const activity = slice?.activity ?? null
    const words = activity === null ? null : MOWER_WORDS[activity]
    const title =
      activity === 'error' && slice?.currentCodeLabel
        ? heroValue(slice.currentCodeLabel)
        : words?.title
    const progress = activity === 'mowing' ? (slice?.progress ?? null) : null
    return {
      reading: reading('lawn-mower-control', words?.state ?? 'unknown', false, title),
      ...(activity === null
        ? {}
        : { tileState: { kind: 'mower', state: MOWER_TILE_STATE[activity] } }),
      rows: [
        {
          id: 'mower',
          icon: 'sprout',
          status: title ?? unknownText,
          controls: implementedOnly(mowerControls(activity), ctx),
        },
      ],
      facts: [
        ...ownBattery(slice?.batteryLevel ?? null, ctx),
        ...(progress === null ? [] : [fact('progress', 'activity', pct(progress), 'primary')]),
      ],
      ...(progress === null
        ? {}
        : {
            tiles: {
              right: [
                {
                  id: 'progress',
                  label: heroPhrase('devices.mower.tiles.right.label.else', 'Progress'),
                  value: pct(progress),
                },
              ],
            },
            scene: { level: unit(progress) },
          }),
    }
  },
)

// ── pet-feeder ─────────────────────────────────────────────────────────────

function feederWords(slice: PetFeederStatus | undefined): StateWords | null {
  if (slice === undefined) return null
  if (slice.status === 'offline') {
    return { state: 'offline', title: heroPhrase('devices.feederWords.title.offline', 'Offline') }
  }
  const fault = petFaultOf(slice.error)
  if (fault !== null) return { state: 'alert', title: heroValue(fault) }
  if (slice.feeding)
    return {
      state: 'running',
      title: heroPhrase('devices.feederWords.title.feeding', 'Dispensing'),
    }
  if (slice.eating)
    return {
      state: 'running',
      title: heroPhrase('devices.feederWords.title.eating', 'Pet is eating'),
    }
  if (slice.lowFood) {
    return {
      state: 'standby',
      title: heroPhrase('devices.feederWords.title.lowFood', 'Food is low'),
    }
  }
  return { state: 'idle', title: heroPhrase('devices.feederWords.title', 'Ready') }
}

/** The manual portion the card offers: the last one given, else the hardware minimum. */
function feedArgs(slice: PetFeederStatus): HeroArgs {
  if (slice.isDualHopper) {
    return {
      hopper1: slice.lastFeedHopper1 ?? PET_FEEDER_MANUAL_FEED_MIN,
      hopper2: slice.lastFeedHopper2 ?? PET_FEEDER_MANUAL_FEED_MIN,
    }
  }
  return { grams: slice.lastFeedGrams ?? PET_FEEDER_MANUAL_FEED_MIN }
}

function feederControls(slice: PetFeederStatus): Draft<HeroControl>[] {
  const primary = slice.feeding
    ? action(
        'feeder.cancel',
        heroPhrase('devices.feederControls.primary.feeding', 'Cancel'),
        'square',
        'pet-feeder',
        'cancelFeed',
        {},
        'primary',
      )
    : action(
        'feeder.feed',
        slice.isDualHopper
          ? heroPhrase('devices.feederControls.primary.isDualHopper', 'Feed')
          : heroPhrase('devices.feederControls.primary.else', 'Feed {petFeederManualFeedMin} g', {
              petFeederManualFeedMin: String(slice.lastFeedGrams ?? PET_FEEDER_MANUAL_FEED_MIN),
            }),
        'bone',
        'pet-feeder',
        'feed',
        feedArgs(slice),
        'primary',
      )
  return [
    asAction(primary),
    asAction(
      action(
        'feeder.call',
        heroPhrase('devices.feederControls', 'Call pet'),
        'volume-2',
        'pet-feeder',
        'callPet',
      ),
    ),
    {
      kind: 'toggle',
      id: 'feeder.child-lock',
      label: heroPhrase('devices.feederControls.label', 'Child lock'),
      on: slice.childLock,
      turnOn: action(
        'feeder.child-lock.on',
        heroPhrase('devices.feederControls.turnOn', 'Lock'),
        'lock',
        'pet-feeder',
        'setChildLock',
        { on: true },
      ),
      turnOff: action(
        'feeder.child-lock.off',
        heroPhrase('devices.feederControls.turnOff', 'Unlock'),
        'lock-open',
        'pet-feeder',
        'setChildLock',
        { on: false },
      ),
    },
  ]
}

const feederContribution = contribution('pet-feeder', PetFeederStatusSchema, (slice, ctx) => {
  const words = feederWords(slice)
  const last = slice?.lastFeedGrams ?? null
  return {
    reading: reading('pet-feeder', words?.state ?? 'unknown', false, words?.title),
    rows: [
      {
        id: 'feeder',
        icon: 'bone',
        status: words?.title ?? unknownText,
        controls: slice === undefined ? [] : feederControls(slice),
      },
    ],
    facts: [
      ...(slice?.lowFood === true
        ? [fact('level', 'bone', heroPhrase('devices.feeder.facts.lowFood', 'Food low'), 'warning')]
        : []),
      ...(last === null
        ? []
        : [
            fact(
              'last-run',
              'clock',
              heroPhrase('devices.feeder.facts.else', 'Last {last} g', { last: String(last) }),
            ),
          ]),
      ...ownBattery(slice?.powerSource === 'battery' ? slice.batteryPower : null, ctx),
    ],
    tiles: {
      left: [
        ...(slice?.foodLevel == null
          ? []
          : [
              {
                id: 'tank',
                label: heroPhrase('devices.feeder.tiles.left.tank', 'Tank'),
                value: pct(slice.foodLevel),
              },
            ]),
        ...(last === null
          ? []
          : [
              {
                id: 'last-portion',
                label: heroPhrase('devices.feeder.tiles.left.lastPortion', 'Last portion'),
                value: heroValue(`${last} g`),
              },
            ]),
      ],
    },
  }
})

// ── pet-fountain ───────────────────────────────────────────────────────────

const fountainContribution = contribution('pet-fountain', PetFountainStatusSchema, (slice) => {
  const pump = slice?.pumpRunning ?? null
  const fault = petFaultOf(slice?.error ?? null)
  const empty = slice?.empty === true
  const state: HeroState =
    slice === undefined
      ? 'unknown'
      : fault !== null || empty
        ? 'alert'
        : pump === null
          ? 'unknown'
          : pump
            ? 'running'
            : 'off'
  const title =
    slice === undefined
      ? undefined
      : fault !== null
        ? heroValue(fault)
        : empty
          ? heroPhrase('devices.fountain.title.fault.empty', 'Tank empty')
          : pump === null
            ? undefined
            : pump
              ? heroPhrase('devices.fountain.title.fault.pump', 'Pump running')
              : heroPhrase('devices.fountain.title.fault', 'Pump off')
  const level = slice?.waterLevel ?? null
  const control: Draft<HeroControl> = {
    kind: 'toggle',
    id: 'fountain.pump',
    label: heroPhrase('devices.fountain.control.label', 'Pump'),
    on: pump,
    turnOn: action(
      'fountain.pump.on',
      heroPhrase('devices.fountain.control.turnOn', 'Pump on'),
      'droplets',
      'pet-fountain',
      'setPump',
      { on: true },
      'primary',
    ),
    turnOff: action(
      'fountain.pump.off',
      heroPhrase('devices.fountain.control.turnOff', 'Pump off'),
      'square',
      'pet-fountain',
      'setPump',
      { on: false },
    ),
  }
  return {
    reading: reading('pet-fountain', state, false, title),
    rows: [
      {
        id: 'fountain',
        icon: 'droplets',
        status: title ?? unknownText,
        controls: slice === undefined ? [] : [control],
      },
    ],
    ...(level === null
      ? {}
      : {
          facts: [
            fact(
              'level',
              'droplets',
              heroPhrase('devices.fountain.facts.else', 'Water {level}%', {
                level: String(Math.round(level)),
              }),
              level <= 20 ? 'warning' : 'primary',
            ),
          ],
          tiles: {
            left: [
              {
                id: 'water',
                label: heroPhrase('devices.fountain.tiles.left.water', 'Water'),
                value: pct(level),
              },
              ...(slice?.waterVolume == null
                ? []
                : [
                    {
                      id: 'water-volume',
                      label: heroPhrase('devices.fountain.tiles.left.volume', 'Volume'),
                      // The cap states litres (D944); a fountain's bowl reads better in millilitres.
                      value: heroValue(`${Math.round(slice.waterVolume * 1000)} ml`),
                    },
                  ]),
            ],
          },
          scene: { level: unit(level) },
        }),
  }
})

// ── pump-cycle ─────────────────────────────────────────────────────────────

const minutesOf = (seconds: number): number => Math.max(0, Math.round(seconds / 60))

const pumpCycleContribution = contribution('pump-cycle', PumpCycleStatusSchema, (slice) => {
  const enabled = slice?.enabled ?? null
  const cycle =
    slice?.onTime != null && slice.offTime != null
      ? heroPhrase('devices.pumpCycle.cycle.else', '{onTime} min on · {offTime} min off', {
          onTime: String(minutesOf(slice.onTime)),
          offTime: String(minutesOf(slice.offTime)),
        })
      : null
  const status =
    enabled === null
      ? unknownText
      : enabled
        ? joinText([heroPhrase('devices.pumpCycle.status.enabled', 'Cycling'), cycle])
        : heroPhrase('devices.pumpCycle.status.else', 'Runs continuously')
  return {
    rows: [
      row('pump-cycle', 'timer', status, [
        {
          kind: 'toggle',
          id: 'pump-cycle.enabled',
          label: heroPhrase('devices.pumpCycle.rows.label', 'Pump cycle'),
          on: enabled,
          turnOn: action(
            'pump-cycle.on',
            heroPhrase('devices.pumpCycle.rows.turnOn', 'Cycle the pump'),
            'timer',
            'pump-cycle',
            'setEnabled',
            { on: true },
          ),
          turnOff: action(
            'pump-cycle.off',
            heroPhrase('devices.pumpCycle.rows.turnOff', 'Run continuously'),
            'timer-off',
            'pump-cycle',
            'setEnabled',
            { on: false },
          ),
        },
      ]),
    ],
  }
})

// ── workload ───────────────────────────────────────────────────────────────

const WORKLOAD_WORDS: Readonly<Record<WorkloadState, StateWords>> = {
  running: { state: 'on', title: heroPhrase('devices.workloadWords.running.title', 'Running') },
  paused: { state: 'standby', title: heroPhrase('devices.workloadWords.paused.title', 'Paused') },
  stopped: { state: 'off', title: heroPhrase('devices.workloadWords.stopped.title', 'Stopped') },
  starting: {
    state: 'running',
    title: heroPhrase('devices.workloadWords.starting.title', 'Starting'),
  },
  stopping: {
    state: 'running',
    title: heroPhrase('devices.workloadWords.stopping.title', 'Stopping'),
  },
  crashed: { state: 'alert', title: heroPhrase('devices.workloadWords.crashed.title', 'Crashed') },
}

/** The state of a VM, container or host; its controls stay on the workload card. */
const workloadContribution = contribution('workload', WorkloadStatusSchema, (slice) => {
  const state = slice?.state ?? null
  if (state === null) return { reading: reading('workload', 'unknown') }
  const words = WORKLOAD_WORDS[state]
  return { reading: reading('workload', words.state, false, words.title) }
})

export const DEVICES_FAMILY_CONTRIBUTIONS: Readonly<Record<string, HeroContribution>> = {
  'fan-control': fanContribution,
  'vacuum-control': vacuumContribution,
  'lawn-mower-control': mowerContribution,
  'pet-feeder': feederContribution,
  'pet-fountain': fountainContribution,
  'pump-cycle': pumpCycleContribution,
  workload: workloadContribution,
}
