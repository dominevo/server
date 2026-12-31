/**
 * What each capability contributes to a hero (D1023). The map is typed against
 * the cap's own status schema: a slice is parsed at the boundary, and one that
 * does not parse reads as "not answered", never as a value.
 *
 * Capabilities contribute, device types never do (D14): nothing here looks at a
 * vendor. A type only chooses which ROWS its layout carries and how it looks.
 * `HERO_CAP_COVERAGE` (the second file of this directory) says, for every
 * device cap, whether it contributes and why it does not; the guard
 * `scripts/check-cap-hero-contributions.ts` keeps it complete.
 */
import { batteryTone } from './battery-tone.js'
import { BatteryStatusSchema } from '../../capabilities/battery.cap.js'
import { ConsumablesStatusSchema } from '../../capabilities/consumables.cap.js'
import { ContactStatusSchema } from '../../capabilities/contact.cap.js'
import { DishwasherStatusSchema, type DishwasherStatus } from '../../capabilities/dishwasher.cap.js'
import { MediaPlayerStatusSchema } from '../../capabilities/media-player.cap.js'
import { MotionTriggerStatusSchema } from '../../capabilities/motion-trigger.cap.js'
import { NetworkLinkStatusSchema } from '../../capabilities/network-link.cap.js'
import { PowerMeterStatusSchema } from '../../capabilities/power-meter.cap.js'
import { PowerSourceStateSchema } from '../../capabilities/power-source.cap.js'
import { RunningStateStatusSchema } from '../../capabilities/running-state.cap.js'
import { SwitchStatusSchema } from '../../capabilities/switch.cap.js'
import {
  TimedRunStatusSchema,
  timedRunLimitOf,
  timedRunQuickRun,
  timedRunRemaining,
  type TimedRunUnit,
} from '../../capabilities/timed-run.cap.js'
import { isSiren } from '../device-kind.js'
import { DeviceFeature, DeviceType } from '../device-type.js'
import type { VocabIcon } from './cap-vocabulary-icon.js'
import {
  action,
  asAction,
  contribution,
  elapsedText,
  fact,
  measured,
  reading,
  type HeroContribution,
} from './hero-contribution-kit.js'
import { contactMeasurement, emptyMeasurement, powerMeasurement } from './hero-measurement.js'
import type { HeroContext, StateReading } from './hero-fragment.js'
import type { HeroConfirm } from './hero-action.js'
import { REMOTE_OPEN_ACTION_ID } from './hero-model.js'
import type {
  HeroArgs,
  HeroBadge,
  HeroControl,
  HeroDetail,
  HeroFact,
  HeroRow,
  HeroSideTile,
} from './hero-model.js'
import type { HeroState } from './hero-state.js'
import { ACCESS_FAMILY_CONTRIBUTIONS } from './hero-contributions-access.js'
import { DEVICES_FAMILY_CONTRIBUTIONS } from './hero-contributions-devices.js'
import { ACTUATORS_FAMILY_CONTRIBUTIONS } from './hero-contributions-actuators.js'
import { GROUPS_FAMILY_CONTRIBUTIONS } from './hero-contributions-groups.js'
import { SENSORS_FAMILY_CONTRIBUTIONS } from './hero-contributions-sensors.js'
import { CLIMATE_FAMILY_CONTRIBUTIONS } from './hero-contributions-climate.js'
import { HEAT_PUMP_FAMILY_CONTRIBUTIONS } from './hero-contributions-heat-pump.js'
import { HEALTH_CONTRIBUTIONS } from './hero-contributions-health.js'
import { LOCATION_CONTRIBUTION } from './hero-contributions-location.js'
import {
  deriveMediaPlayerView,
  projectedPositionMs,
  type MediaPlayerView,
} from './media-player-view.js'
import {
  type Draft,
  type HeroPhrase,
  NOT_REPORTED_PHRASE,
  heroDecimal,
  heroPhrase,
  heroValue,
} from './hero-draft.js'
import { isKnownChangeTime } from '../level-change-stamp.js'

function minutesLeft(seconds: number): HeroPhrase {
  const m = Math.ceil(seconds / 60)
  return heroPhrase('core.minutesLeft', '{m} min left', { m: String(m) })
}

/** A time left as a tile reads it: "38 min", "1 h 12". */
function durationText(seconds: number): HeroPhrase {
  const m = Math.ceil(seconds / 60)
  if (m < 60) return heroValue(`${m} min`)
  const text = `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
  return heroValue(text)
}

// ── switch ─────────────────────────────────────────────────────────────────

/** What makes a siren sound asks first, whichever cap drives it; every other device runs at once. */
const soundsConfirm = (ctx: HeroContext): HeroConfirm | null =>
  isSiren(ctx.type, ctx.role) ? 'press' : null

const switchContribution = contribution('switch', SwitchStatusSchema, (slice, ctx) => {
  const on = slice?.on ?? null
  const state = reading('switch', on === null ? 'unknown' : on ? 'on' : 'off')
  // A switch that only reports its state (its provider said so) offers no on/off.
  if (ctx.switchOptions?.supportsSetState === false) return { reading: state }
  return {
    reading: state,
    ownPower: {
      source: 'switch',
      on,
      assumed: false,
      turnOn: action(
        'own-power.on',
        heroPhrase('core.switch.ownPower.turnOn', 'Turn on'),
        'power',
        'switch',
        'setState',
        {
          on: true,
        },
        'normal',
        soundsConfirm(ctx),
      ),
      turnOff: action(
        'own-power.off',
        heroPhrase('core.switch.ownPower.turnOff', 'Turn off'),
        'power-off',
        'switch',
        'setState',
        { on: false },
      ),
    },
  }
})

// ── running-state ──────────────────────────────────────────────────────────

const runningStateContribution = contribution(
  'running-state',
  RunningStateStatusSchema,
  (slice, ctx) => {
    const running = slice?.running ?? null
    const phase = slice?.phase ?? null
    const detail: Draft<HeroDetail>[] = []
    if (slice?.since != null) {
      detail.push({
        id: 'since',
        label: heroPhrase('core.runningState.tiles.left.since', 'Since'),
        value: slice.since,
        unit: 'ms-epoch',
      })
    }
    if (phase !== null)
      detail.push({
        id: 'phase',
        label: heroPhrase('core.runningState.tiles.left.phase', 'Phase'),
        value: phase,
        unit: null,
      })
    return {
      reading: reading(
        'running-state',
        running === null ? 'unknown' : running ? 'running' : 'idle',
      ),
      consumption: {
        priority: 1,
        slot: {
          kind: 'running',
          running,
          since: slice?.since ?? null,
          phase,
          detail,
        },
      },
      ...(phase !== null && running === true
        ? {
            facts: [fact('phase', 'activity', heroValue(phase), 'primary')],
          }
        : {}),
      ...(running === true && (phase !== null || slice?.since != null)
        ? {
            tiles: {
              ...(phase === null
                ? {}
                : {
                    left: [
                      {
                        id: 'phase',
                        label: heroPhrase('core.runningState.tiles.left.label.running', 'Phase'),
                        value: heroValue(phase),
                      },
                    ],
                  }),
              ...(slice?.since == null || elapsedText(slice.since, ctx.now) === null
                ? {}
                : {
                    right: [
                      {
                        id: 'since',
                        label: heroPhrase('core.runningState.tiles.right.label.running', 'Started'),
                        value: elapsedText(slice.since, ctx.now) ?? heroValue(''),
                      },
                    ],
                  }),
            },
          }
        : {}),
    }
  },
)

// ── power-meter ────────────────────────────────────────────────────────────

const powerMeterContribution = contribution('power-meter', PowerMeterStatusSchema, (slice) => {
  if (slice?.power === undefined) {
    // Only the delivered power is known (a switch's PoE total): it is the card's value, labelled
    // as delivered, and it is not the device's own draw so it feeds no consumption slot.
    if (slice?.deliveredPower === undefined) return { measurement: emptyMeasurement('power') }
    const delivered = Math.round(slice.deliveredPower)
    const deliveredText = heroValue(`${delivered} W`)
    return measured(
      {
        facts: [
          fact(
            'power',
            'zap',
            heroPhrase('core.powerMeter.facts.delivered', 'Delivered {delivered} W', {
              delivered: String(delivered),
            }),
            delivered > 0 ? 'primary' : 'muted',
          ),
        ],
        tilesFallback: true,
        tiles: {
          right: [
            {
              id: 'delivered',
              label: heroPhrase('core.powerMeter.tiles.right.delivered', 'Delivered'),
              value: deliveredText,
            },
          ],
        },
      },
      powerMeasurement(slice.deliveredPower, slice.lastFetchedAt),
    )
  }
  const detail: Draft<HeroDetail>[] = []
  if (slice.energy !== undefined) {
    detail.push({
      id: 'energy',
      label: heroPhrase('core.powerMeter.tiles.left.energy', 'Energy'),
      value: slice.energy,
      unit: 'kWh',
    })
  }
  if (slice.voltage !== undefined) {
    detail.push({
      id: 'voltage',
      label: heroPhrase('core.powerMeter.tiles.left.voltage', 'Voltage'),
      value: slice.voltage,
      unit: 'V',
    })
  }
  if (slice.current !== undefined) {
    detail.push({
      id: 'current',
      label: heroPhrase('core.powerMeter.tiles.left.current', 'Current'),
      value: slice.current,
      unit: 'A',
    })
  }
  if (slice.powerFactor !== undefined) {
    detail.push({
      id: 'power-factor',
      label: heroPhrase('core.powerMeter.tiles.left.powerFactor', 'Power factor'),
      value: Math.round(slice.powerFactor * 100) / 100,
      unit: null,
    })
  }
  const watts = Math.round(slice.power)
  const text = heroValue(`${watts} W`)
  return measured(
    {
      consumption: {
        priority: 2,
        slot: { kind: 'power', watts: slice.power, detail },
      },
      facts: [fact('power', 'zap', text, watts > 0 ? 'primary' : 'muted')],
      tilesFallback: true,
      tiles: {
        right: [
          {
            id: 'power',
            label: heroPhrase('core.powerMeter.tiles.right.label', 'Power'),
            value: text,
          },
        ],
        ...(slice.energy === undefined
          ? {}
          : {
              left: [
                {
                  id: 'energy',
                  label: heroPhrase('core.powerMeter.tiles.left.label.else', 'Energy'),
                  value: heroDecimal(String(slice.energy), ' kWh'),
                },
              ],
            }),
      },
    },
    powerMeasurement(slice.power, slice.lastFetchedAt),
  )
})

// ── battery / network-link ─────────────────────────────────────────────────

const batteryContribution = contribution('battery', BatteryStatusSchema, (slice, ctx) => {
  const level = slice?.level ?? null
  const badge: Draft<HeroBadge> = {
    id: 'battery',
    icon: 'battery',
    tone: batteryTone(level),
    value: level,
    label:
      level === null
        ? heroPhrase('core.battery.badge.label.level', 'Battery')
        : heroPhrase('core.battery.badge.label.else', 'Battery {level}%', { level: String(level) }),
    ...(slice?.voltage == null ? {} : { volts: slice.voltage }),
  }
  return {
    badges: [badge],
    ...(level === null
      ? {}
      : {
          facts: [fact('battery', 'battery', badge.label, badge.tone)],
          // A personal device's card already carries the battery chip: no second one in the scene.
          ...(ctx.type === DeviceType.PersonalDevice
            ? {}
            : {
                tilesFallback: true,
                tiles: {
                  left: [
                    {
                      id: 'battery',
                      label: heroPhrase('core.battery.tiles.left.label.else', 'Battery'),
                      value: heroValue(`${level}%`),
                      tone: badge.tone,
                    },
                  ],
                },
              }),
        }),
  }
})

const networkLinkContribution = contribution('network-link', NetworkLinkStatusSchema, (slice) => {
  const signal = slice?.signal ?? null
  const known = slice !== undefined && slice.type !== 'unknown'
  const badge: Draft<HeroBadge> = {
    id: 'network-link',
    icon: 'wifi',
    tone: !known ? 'muted' : signal !== null && signal < 30 ? 'warning' : 'success',
    value: signal,
    label: known
      ? heroValue(slice.type)
      : heroPhrase('core.networkLink.badge.label.else', 'Link unknown'),
  }
  return {
    badges: [badge],
    ...(known ? { facts: [fact('link', 'wifi', badge.label, badge.tone)] } : {}),
  }
})

// ── contact / motion-trigger ───────────────────────────────────────────────

const contactContribution = contribution('contact', ContactStatusSchema, (slice) => {
  // The sensor's own words: never the On / Off of a switch (planning#1696).
  const words =
    slice === undefined
      ? null
      : slice.entryOpen
        ? heroPhrase('core.contact.row.status.entryOpen', 'Open')
        : heroPhrase('core.contact.row.status.else', 'Closed')
  const row: Draft<HeroRow> = {
    id: 'contact',
    icon: slice?.entryOpen === true ? 'door-open' : 'door-closed',
    status: words ?? NOT_REPORTED_PHRASE,
    controls: [],
  }
  return measured(
    {
      reading: reading(
        'contact',
        slice === undefined ? 'unknown' : slice.entryOpen ? 'on' : 'off',
        false,
        words ?? undefined,
      ),
      rows: [row],
      ...(slice === undefined ? {} : { scene: { mode: slice.entryOpen ? 'open' : 'closed' } }),
    },
    slice === undefined
      ? emptyMeasurement('contact')
      : // 0 or 1 = the transition was never observed.
        contactMeasurement(
          slice.entryOpen,
          isKnownChangeTime(slice.lastChangedAt) ? slice.lastChangedAt : null,
        ),
  )
})

const motionTriggerContribution = contribution(
  'motion-trigger',
  MotionTriggerStatusSchema,
  (slice) => {
    const on = slice?.enabled ?? null
    const toggle: Draft<HeroControl> = {
      kind: 'toggle',
      id: 'motion-trigger.toggle',
      label: heroPhrase('core.motionTrigger.toggle.label', 'Follow motion'),
      on,
      turnOn: action(
        'motion-trigger.on',
        heroPhrase('core.motionTrigger.toggle.turnOn', 'Enable'),
        'activity',
        'motion-trigger',
        'setMotionTrigger',
        { enabled: true },
      ),
      turnOff: action(
        'motion-trigger.off',
        heroPhrase('core.motionTrigger.toggle.turnOff', 'Disable'),
        'activity',
        'motion-trigger',
        'setMotionTrigger',
        { enabled: false },
      ),
    }
    return {
      rows: [
        {
          id: 'motion-trigger',
          icon: 'activity',
          status:
            on === null
              ? NOT_REPORTED_PHRASE
              : on
                ? heroPhrase('core.motionTrigger.rows.status.on', 'Follows motion')
                : heroPhrase('core.motionTrigger.rows.status.else', 'Ignores motion'),
          controls: [toggle],
        },
      ],
    }
  },
)

// ── timed-run ──────────────────────────────────────────────────────────────

/** The armed run's length: "Timer 25 min". */
function timerTile(quickRun: {
  readonly duration: number
  readonly unit: string
}): Draft<HeroSideTile> {
  const text = `${quickRun.duration} ${quickRun.unit}`
  return { id: 'timer', label: heroPhrase('core.timerTile.label', 'Timer'), value: heroValue(text) }
}

function remainingWords(amount: number, unit: TimedRunUnit): HeroPhrase {
  const word = unit === 'min' ? 'min' : 's'
  return heroValue(`${amount} ${word}`)
}

const timedRunContribution = contribution('timed-run', TimedRunStatusSchema, (slice, ctx) => {
  const limit = timedRunLimitOf(ctx.type, ctx.role)
  // Bound on every device that has a switch (D1097): the limit is the one table's, never null.
  const quickRun = slice?.quickRun ?? timedRunQuickRun(limit, null)
  const activeUntil =
    slice?.activeUntil != null && slice.activeUntil > ctx.now ? slice.activeUntil : null
  const runArgs: HeroArgs = {
    duration: quickRun.duration,
    unit: quickRun.unit,
  }
  const label = heroPhrase('core.timedRun.label', 'Run {duration} {unit}', {
    duration: String(quickRun.duration),
    unit: String(quickRun.unit),
  })
  const run = action(
    'timed-run.run',
    label,
    'timer',
    'timed-run',
    'runFor',
    runArgs,
    'primary',
    soundsConfirm(ctx),
  )
  const cancel = action(
    'timed-run.cancel',
    heroPhrase('core.timedRun.cancel', 'Stop'),
    'timer-off',
    'timed-run',
    'cancel',
  )
  const restart = action(
    'timed-run.restart',
    heroPhrase('core.timedRun.restart', 'Restart'),
    'rotate-cw',
    'timed-run',
    'runFor',
    runArgs,
    'normal',
    soundsConfirm(ctx),
  )
  const remaining =
    activeUntil === null ? null : timedRunRemaining(activeUntil, ctx.now, quickRun.unit)
  const words = remaining === null ? null : remainingWords(remaining, quickRun.unit)
  const row: Draft<HeroRow> = {
    id: 'run-for',
    icon: 'timer',
    status:
      words === null
        ? heroPhrase('core.timedRun.row.status.words', 'Run for {duration} {unit}', {
            duration: String(quickRun.duration),
            unit: String(quickRun.unit),
          })
        : heroPhrase('core.timedRun.row.status.else', 'Stops in {words}', { words: words }),
    controls: activeUntil === null ? [asAction(run)] : [asAction(cancel), asAction(restart)],
  }
  const armed = activeUntil === null ? {} : { right: [timerTile(quickRun)] }
  return {
    timedRun: { activeUntil, quickRun, run, cancel, remaining },
    rows: [row],
    tilesFallback: true,
    tiles: armed,
  }
})

// ── power-source ───────────────────────────────────────────────────────────

const powerSourceContribution = contribution(
  'power-source',
  PowerSourceStateSchema,
  (slice, ctx) => {
    // The linked switch ANSWERED it only reports: on / off would always be refused (D1058).
    const settable = ctx.powerSupplySettable !== false
    return {
      powerSupply: {
        on: slice?.switchOn ?? null,
        confirmOffWhileRunning: ctx.running === true,
        running: ctx.running ?? null,
        powerOn: settable
          ? action(
              'power-supply.on',
              heroPhrase('core.powerSource.powerSupply.powerOn.settable', 'Power on'),
              'plug',
              'power-source',
              'powerOn',
            )
          : null,
        powerOff: settable
          ? action(
              'power-supply.off',
              heroPhrase('core.powerSource.powerSupply.powerOff.settable', 'Power off'),
              'plug-zap',
              'power-source',
              'powerOff',
              {},
              'normal',
              'off-while-running',
            )
          : null,
        restart: action(
          'power-supply.restart',
          heroPhrase('core.powerSource.powerSupply.restart', 'Restart'),
          'rotate-cw',
          'power-source',
          'forceRestart',
        ),
      },
    }
  },
)

// ── remote / consumables ───────────────────────────────────────────────────

/** The remote cap has no status: the model's input carries how many commands it holds. */
const remoteContribution: HeroContribution = {
  cap: 'remote',
  contribute: (_slice, ctx) =>
    ctx.remoteCommands === 0
      ? {}
      : {
          remote: {
            commands: ctx.remoteCommands,
            open: action(
              REMOTE_OPEN_ACTION_ID,
              heroPhrase('core.remote.contribute.remote.open.else', 'Remote'),
              'gamepad-2',
              'remote',
              'open',
            ),
          },
        },
}

const ATTENTION_STATUSES: readonly string[] = ['low', 'empty', 'replace']

const consumablesContribution = contribution('consumables', ConsumablesStatusSchema, (slice) => {
  if (slice === undefined) return { consumables: { items: [], attention: 0 } }
  const items = slice.items.map((item) => ({
    key: item.key,
    label: item.label,
    level: item.level,
    needsAttention: item.status !== null && ATTENTION_STATUSES.includes(item.status),
  }))
  const attention = items.filter((i) => i.needsAttention).length
  return {
    consumables: { items, attention },
    ...(attention === 0
      ? {}
      : {
          facts: [
            fact(
              'consumables',
              null,
              heroPhrase('core.consumables.facts.else', '{attention} to check', {
                attention: String(attention),
              }),
              'warning',
            ),
          ],
        }),
  }
})

// ── dishwasher ─────────────────────────────────────────────────────────────

const pct = (n: number): HeroPhrase => heroValue(`${Math.round(n)}%`)

const dishCycle = (
  id: string,
  label: HeroPhrase,
  icon: VocabIcon,
  method: string,
  emphasis: 'primary' | 'normal' = 'normal',
): Draft<HeroControl> =>
  asAction(action(`cycle.${id}`, label, icon, 'dishwasher', method, {}, emphasis))

/** Pause / resume / stop, per what the appliance is doing; nothing while it is not running. */
function dishwasherCycleControls(
  state: DishwasherStatus['state'] | undefined,
): Draft<HeroControl>[] {
  if (state === 'running') {
    return [
      dishCycle('pause', heroPhrase('core.dishwasher.cycle.pause', 'Pause'), 'pause', 'pause'),
      dishCycle('stop', heroPhrase('core.dishwasher.cycle.stop', 'Stop'), 'square', 'stop'),
    ]
  }
  if (state === 'paused') {
    return [
      dishCycle(
        'resume',
        heroPhrase('core.dishwasher.cycle.resume', 'Resume'),
        'play',
        'resume',
        'primary',
      ),
      dishCycle('stop', heroPhrase('core.dishwasher.cycle.stop', 'Stop'), 'square', 'stop'),
    ]
  }
  return []
}

const OPERATION_WORDS: Readonly<Record<string, HeroPhrase>> = {
  Run: heroPhrase('core.operationWords.run', 'Running'),
  Pause: heroPhrase('core.operationWords.pause', 'Paused'),
  Finished: heroPhrase('core.operationWords.finished', 'Finished'),
  Ready: heroPhrase('core.operationWords.ready', 'Ready'),
  Inactive: heroPhrase('core.operationWords.inactive', 'Idle'),
  DelayedStart: heroPhrase('core.operationWords.delayedStart', 'Delayed start'),
  ActionRequired: heroPhrase('core.operationWords.actionRequired', 'Action needed'),
  Error: heroPhrase('core.operationWords.error', 'Error'),
  Aborting: heroPhrase('core.operationWords.aborting', 'Stopping'),
}

/** The appliance tile's word for the cap's coarse state: `finished` is `done`. */
const APPLIANCE_TILE_STATE: Readonly<
  Record<Exclude<DishwasherStatus['state'], 'unavailable'>, string>
> = {
  idle: 'idle',
  running: 'running',
  paused: 'paused',
  finished: 'done',
  error: 'error',
}

const dishwasherContribution = contribution('dishwasher', DishwasherStatusSchema, (slice, ctx) => {
  const state: HeroState =
    slice === undefined || slice.state === 'unavailable'
      ? 'unknown'
      : slice.state === 'running'
        ? 'running'
        : slice.state === 'error'
          ? 'alert'
          : 'idle'
  const rows: Draft<HeroRow>[] = []
  const progress = slice?.progress ?? null
  if (progress !== null) {
    rows.push({
      id: 'progress',
      icon: 'activity',
      status: pct(progress),
      controls: [],
      progress: progress / 100,
    })
  }
  const cycle = dishwasherCycleControls(slice?.state)
  if (cycle.length > 0)
    rows.push({
      id: 'cycle',
      icon: 'activity',
      status: null,
      controls: cycle,
    })
  // Its PowerState is the appliance's main power, a secondary row action — never the own-power slot.
  if (slice?.powerOn != null) {
    rows.push({
      id: 'appliance-power',
      icon: 'power',
      status: slice.powerOn
        ? heroPhrase('core.dishwasher.status.powerOn', 'Powered on')
        : heroPhrase('core.dishwasher.status.else', 'Standby'),
      controls: [
        {
          kind: 'toggle',
          id: 'appliance-power.toggle',
          label: heroPhrase('core.dishwasher.controls.label.else', 'Appliance power'),
          on: slice.powerOn,
          turnOn: action(
            'appliance-power.on',
            heroPhrase('core.dishwasher.controls.turnOn.else', 'Power on'),
            'power',
            'dishwasher',
            'setPower',
            { on: true },
          ),
          turnOff: action(
            'appliance-power.off',
            heroPhrase('core.dishwasher.controls.turnOff.else', 'Standby'),
            'power-off',
            'dishwasher',
            'setPower',
            { on: false },
          ),
        },
      ],
    })
  }
  const remaining = slice?.remaining ?? null
  const phase =
    slice?.operationState == null ? null : (OPERATION_WORDS[slice.operationState] ?? null)
  const program = slice?.program ?? slice?.selectedProgram ?? null
  const left: Draft<HeroSideTile>[] = [
    ...(phase === null
      ? []
      : [
          {
            id: 'phase',
            label: heroPhrase('core.dishwasher.tiles.left.phase', 'Phase'),
            value: phase,
          },
        ]),
    ...(program === null
      ? []
      : [
          {
            id: 'program',
            label: heroPhrase('core.dishwasher.tiles.left.program', 'Program'),
            value: heroValue(program),
          },
        ]),
  ]
  return {
    reading: reading('dishwasher', state),
    ...(slice === undefined || slice.state === 'unavailable'
      ? {}
      : { tileState: { kind: 'appliance' as const, state: APPLIANCE_TILE_STATE[slice.state] } }),
    rows,
    ...(remaining === null
      ? {}
      : {
          facts: [fact('remaining', 'timer', minutesLeft(remaining), 'primary')],
        }),
    tiles: {
      left,
      ...(remaining === null
        ? {}
        : {
            right: [
              {
                id: 'ends',
                label: heroPhrase('core.dishwasher.tiles.right.endsAt', 'Ends'),
                value: minutesLeft(remaining),
                tone: 'warning' as const,
                at: ctx.now + remaining * 1000,
              },
              {
                id: 'remaining',
                label: heroPhrase('core.dishwasher.tiles.right.remaining', 'Left'),
                value: durationText(remaining),
              },
            ],
          }),
    },
    ...(progress === null ? {} : { scene: { level: progress / 100 } }),
  }
})

// ── media-player ───────────────────────────────────────────────────────────

const has = (ctx: HeroContext, f: DeviceFeature): boolean => ctx.features.includes(f)

function mediaReading(view: MediaPlayerView): StateReading {
  if (view.power === 'unknown') return reading('media-player', 'unknown')
  if (view.power === 'off') return reading('media-player', 'off', view.stateAssumed)
  if (view.power === 'standby') return reading('media-player', 'standby', view.stateAssumed)
  if (view.running === 'playing' || view.running === 'buffering') {
    return reading('media-player', 'running', view.stateAssumed)
  }
  return reading('media-player', view.running === 'none' ? 'on' : 'idle', view.stateAssumed)
}

const mp = (
  id: string,
  label: HeroPhrase,
  icon: VocabIcon,
  method: string,
  emphasis: 'primary' | 'normal' = 'normal',
): Draft<HeroControl> =>
  asAction(action(`playback.${id}`, label, icon, 'media-player', method, {}, emphasis))

function playbackControls(view: MediaPlayerView, ctx: HeroContext): Draft<HeroControl>[] {
  const controls: Draft<HeroControl>[] = []
  const stop = has(ctx, DeviceFeature.MediaPlayerStop)
  if (view.power === 'unknown') {
    // Nothing is known: every declared action is offered separately, none is guessed.
    controls.push(
      mp('play', heroPhrase('core.playback.play', 'Play'), 'play', 'play'),
      mp('pause', heroPhrase('core.playback.pause', 'Pause'), 'pause', 'pause'),
    )
    if (stop) controls.push(mp('stop', heroPhrase('core.playback.stop', 'Stop'), 'square', 'stop'))
    return controls
  }
  if (view.power !== 'on') return controls
  if (view.transport.previous)
    controls.push(
      mp('previous', heroPhrase('core.playback.previous', 'Previous'), 'skip-back', 'previous'),
    )
  if (view.transport.playPause) {
    if (view.running === 'playing' || view.running === 'buffering') {
      controls.push(
        mp('pause', heroPhrase('core.playback.pause', 'Pause'), 'pause', 'pause', 'primary'),
      )
    } else if (view.running === 'none') {
      controls.push(
        mp('play', heroPhrase('core.playback.play', 'Play'), 'play', 'play'),
        mp('pause', heroPhrase('core.playback.pause', 'Pause'), 'pause', 'pause'),
      )
    } else {
      controls.push(mp('play', heroPhrase('core.playback.play', 'Play'), 'play', 'play', 'primary'))
    }
  }
  if (view.transport.stop)
    controls.push(mp('stop', heroPhrase('core.playback.stop', 'Stop'), 'square', 'stop'))
  if (view.transport.next)
    controls.push(mp('next', heroPhrase('core.playback.next', 'Next'), 'skip-forward', 'next'))
  return controls
}

function volumeControls(
  view: MediaPlayerView,
  volumeLevel: number | null,
  muted: boolean | null,
): Draft<HeroControl>[] {
  const controls: Draft<HeroControl>[] = []
  if (view.volume === 'slider') {
    controls.push({
      kind: 'slider',
      id: 'volume.level',
      label: heroPhrase('core.volumeControls.label.slider', 'Volume'),
      value: view.volumeKnown ? volumeLevel : null,
      min: 0,
      max: 100,
      step: 1,
      unit: '%',
      call: { cap: 'media-player', method: 'setVolume', args: {} },
      valueArg: 'volumeLevel',
    })
  }
  if (view.volume === 'steps') {
    controls.push(
      asAction(
        action(
          'volume.down',
          heroPhrase('core.volumeControls.volumeDown', 'Volume down'),
          'volume-1',
          'media-player',
          'volumeDown',
        ),
      ),
      asAction(
        action(
          'volume.up',
          heroPhrase('core.volumeControls.volumeUp', 'Volume up'),
          'volume-2',
          'media-player',
          'volumeUp',
        ),
      ),
    )
  }
  if (view.mute && !view.muteKnown) {
    // No readback (an infrared set): a momentary key. It sends; no state is kept or shown.
    controls.push({
      kind: 'action',
      action: action(
        'volume.mute',
        heroPhrase('core.volumeControls.action.mute', 'Mute'),
        'volume-x',
        'media-player',
        'setMute',
        { muted: true },
      ),
    })
  } else if (view.mute) {
    controls.push({
      kind: 'toggle',
      id: 'volume.mute',
      label: heroPhrase('core.volumeControls.label.mute', 'Mute'),
      on: muted,
      turnOn: action(
        'volume.mute',
        heroPhrase('core.volumeControls.turnOn.mute', 'Mute'),
        'volume-x',
        'media-player',
        'setMute',
        { muted: true },
      ),
      turnOff: action(
        'volume.unmute',
        heroPhrase('core.volumeControls.turnOff.mute', 'Unmute'),
        'volume-2',
        'media-player',
        'setMute',
        { muted: false },
      ),
    })
  }
  return controls
}

const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const sec = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

const REPEAT_MODES = ['off', 'all', 'one'] as const

/** Shuffle and repeat, drawn only when the player declares them and reports a value. */
function modeControls(
  view: MediaPlayerView,
  shuffle: boolean | null,
  repeat: string | null,
): Draft<HeroControl>[] {
  const controls: Draft<HeroControl>[] = []
  if (view.shuffle) {
    controls.push({
      kind: 'toggle',
      id: 'playback.shuffle',
      label: heroPhrase('core.modeControls.label.shuffle', 'Shuffle'),
      on: shuffle,
      turnOn: action(
        'playback.shuffle.on',
        heroPhrase('core.modeControls.turnOn.shuffle', 'Shuffle on'),
        'shuffle',
        'media-player',
        'setShuffle',
        { shuffle: true },
      ),
      turnOff: action(
        'playback.shuffle.off',
        heroPhrase('core.modeControls.turnOff.shuffle', 'Shuffle off'),
        'shuffle',
        'media-player',
        'setShuffle',
        { shuffle: false },
      ),
    })
  }
  if (view.repeat) {
    controls.push({
      kind: 'picker',
      id: 'playback.repeat',
      label: heroPhrase('core.modeControls.label.repeat', 'Repeat'),
      current: repeat,
      options: [...REPEAT_MODES],
      call: { cap: 'media-player', method: 'setRepeat', args: {} },
      valueArg: 'repeat',
    })
  }
  return controls
}

/** The tile state of a media player: off while it is off or on standby, else playing or paused. */
function mediaTileState(view: MediaPlayerView): string | null {
  if (view.power === 'unknown') return null
  if (view.power !== 'on') return 'off'
  return view.running === 'playing' || view.running === 'buffering' ? 'playing' : 'paused'
}

const mediaPlayerContribution = contribution(
  'media-player',
  MediaPlayerStatusSchema,
  (slice, ctx) => {
    const view = deriveMediaPlayerView(slice, ctx.features, {
      running: ctx.running,
    })
    const tileState = mediaTileState(view)
    const rows: Draft<HeroRow>[] = []
    const playing = view.nowPlaying
    if (playing !== null && (playing.title !== null || playing.subtitle !== null)) {
      const line = [playing.title, playing.subtitle]
        .filter((p): p is string => p !== null)
        .join(' — ')
      rows.push({
        id: 'now-playing',
        icon: 'music',
        status: heroValue(line),
        controls: [],
      })
    }
    const playback = [
      ...playbackControls(view, ctx),
      ...modeControls(view, slice?.shuffle ?? null, slice?.repeat ?? null),
    ]
    if (playback.length > 0)
      rows.push({
        id: 'playback',
        icon: 'play',
        status: null,
        controls: playback,
      })
    const volume = volumeControls(view, slice?.volumeLevel ?? null, slice?.isMuted ?? null)
    if (volume.length > 0)
      rows.push({
        id: 'volume',
        icon: 'volume-2',
        status: null,
        controls: volume,
      })
    if (view.channel !== null) {
      const channel = view.channel.current
      rows.push({
        id: 'channel',
        icon: 'tv',
        status: channel === null ? null : heroValue(channel),
        controls: [
          asAction(
            action(
              'channel.down',
              heroPhrase('core.mediaPlayer.channelDown', 'Channel down'),
              'chevron-down',
              'media-player',
              'channelDown',
            ),
          ),
          asAction(
            action(
              'channel.up',
              heroPhrase('core.mediaPlayer.channelUp', 'Channel up'),
              'chevron-up',
              'media-player',
              'channelUp',
            ),
          ),
        ],
      })
    }
    if (view.source !== null) {
      const current = view.source.current === '' ? null : view.source.current
      rows.push({
        id: 'source',
        icon: 'radio',
        status: current === null ? null : heroValue(current),
        controls: view.source.selectable
          ? [
              {
                kind: 'picker',
                id: 'source.pick',
                label: heroPhrase('core.mediaPlayer.controls.label.selectable', 'Source'),
                current,
                options: [...view.source.options],
                call: { cap: 'media-player', method: 'selectSource', args: {} },
                valueArg: 'source',
              },
            ]
          : [],
      })
    }
    const volumeNow = view.volumeKnown ? (slice?.volumeLevel ?? null) : null
    const sourceNow =
      view.source === null || view.source.current === '' ? null : view.source.current
    const mode =
      view.running === 'playing' ? 'playing' : view.running === 'paused' ? 'paused' : null
    const facts: Draft<HeroFact>[] = []
    if (sourceNow !== null) facts.push(fact('source', 'radio', heroValue(sourceNow)))
    if (volumeNow !== null) {
      facts.push(fact('volume', 'volume-2', heroValue(`${volumeNow}%`)))
    }
    const duration = slice?.duration ?? null
    const position = slice === undefined ? null : projectedPositionMs(slice, ctx.now)
    if (position !== null && duration !== null && duration > 0) {
      const line = `${clock(position)} / ${clock(duration)}`
      facts.push(fact('progress', 'activity', heroValue(line)))
    }
    const trackNow = slice?.currentMedia?.title ?? null
    const mediaTiles = {
      left: [
        ...(trackNow === null
          ? []
          : [
              {
                label: heroPhrase('core.mediaPlayer.mediaTiles.left.track', 'Track'),
                value: heroValue(trackNow),
              },
            ]),
        ...(sourceNow === null
          ? []
          : [
              {
                label: heroPhrase('core.mediaPlayer.mediaTiles.left.source', 'Source'),
                value: heroValue(sourceNow),
              },
            ]),
      ],
      right:
        volumeNow === null
          ? []
          : [
              {
                id: 'volume.level',
                label: heroPhrase('core.mediaPlayer.mediaTiles.right.label.else', 'Volume'),
                value: heroValue(`${volumeNow}%`),
              },
            ],
    }
    return {
      reading: mediaReading(view),
      ...(tileState === null ? {} : { tileState: { kind: 'media' as const, state: tileState } }),
      facts,
      ...(mediaTiles.left.length === 0 && mediaTiles.right.length === 0
        ? {}
        : { tiles: mediaTiles }),
      scene: {
        ...(mode === null ? {} : { mode }),
        ...(volumeNow === null ? {} : { level: volumeNow / 100 }),
      },
      ...(view.canSwitchPower
        ? {
            ownPower: {
              source: 'media-player' as const,
              on: view.power === 'unknown' ? null : view.power === 'on',
              assumed: view.stateAssumed,
              turnOn: action(
                'own-power.on',
                heroPhrase('core.mediaPlayer.ownPower.turnOn.canSwitchPower', 'Turn on'),
                'power',
                'media-player',
                'turnOn',
              ),
              turnOff: action(
                'own-power.off',
                heroPhrase('core.mediaPlayer.ownPower.turnOff.canSwitchPower', 'Turn off'),
                'power-off',
                'media-player',
                'turnOff',
              ),
            },
          }
        : {}),
      ...(view.artworkUrl === null ? {} : { artworkUrl: view.artworkUrl }),
      rows,
    }
  },
)

export type { HeroContribution } from './hero-contribution-kit.js'

/** Every contributing cap, in the order their fragments are merged. */
export const HERO_CAP_CONTRIBUTIONS: readonly HeroContribution[] = [
  mediaPlayerContribution,
  switchContribution,
  runningStateContribution,
  powerMeterContribution,
  batteryContribution,
  networkLinkContribution,
  contactContribution,
  motionTriggerContribution,
  timedRunContribution,
  powerSourceContribution,
  remoteContribution,
  consumablesContribution,
  dishwasherContribution,
  ...Object.values(ACCESS_FAMILY_CONTRIBUTIONS),
  ...Object.values(DEVICES_FAMILY_CONTRIBUTIONS),
  ...Object.values(GROUPS_FAMILY_CONTRIBUTIONS),
  ...Object.values(ACTUATORS_FAMILY_CONTRIBUTIONS),
  ...Object.values(SENSORS_FAMILY_CONTRIBUTIONS),
  ...Object.values(CLIMATE_FAMILY_CONTRIBUTIONS),
  ...Object.values(HEAT_PUMP_FAMILY_CONTRIBUTIONS),
  LOCATION_CONTRIBUTION,
  ...HEALTH_CONTRIBUTIONS,
]
