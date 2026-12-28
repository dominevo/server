/**
 * The page part of a dishwasher, a washer and a dryer (planning#1422), and the rules it shares with the web card: which
 * phase the machine is in, and what a programme is called. Unknown is never "stopped" (D393).
 */
import { type DishwasherStatus, DishwasherStatusSchema } from '../../capabilities/dishwasher.cap.js'
import { RunningStateStatusSchema } from '../../capabilities/running-state.cap.js'
import { SwitchStatusSchema } from '../../capabilities/switch.cap.js'
import { DeviceType } from '../device-type.js'
import { action } from './hero-contribution-kit.js'
import {
  type Draft,
  type HeroPhrase,
  heroPhrase,
  heroValue,
  NOT_REPORTED_PHRASE,
} from './hero-draft.js'
import type { HeroPageInput } from './hero-page-parts.js'
import type { HeroPageAppliance, HeroPageParts } from './hero-page-schema.js'
import { isKnownChangeTime } from '../level-change-stamp.js'

/**
 * `done` = it ran and stopped while the machine stays powered; `off` = the power feeding it is off;
 * `unknown` = nothing reported.
 */
export type AppliancePhase = HeroPageAppliance['phase']

/** An appliance on a plug: `running-state` says whether a cycle runs, the `switch` whether it is powered at all. */
export function plugAppliancePhase(
  running: boolean | null | undefined,
  switchOn: boolean | null | undefined,
): AppliancePhase {
  if (switchOn === false) return 'off'
  if (running === true) return 'run'
  if (running === false) return switchOn === true ? 'done' : 'idle'
  return 'unknown'
}

const DISH_PHASE: Readonly<Record<DishwasherStatus['state'], AppliancePhase>> = {
  idle: 'idle',
  running: 'run',
  paused: 'pause',
  finished: 'done',
  error: 'error',
  unavailable: 'unknown',
}

export function dishwasherPhase(status: DishwasherStatus): AppliancePhase {
  if (status.powerOn === false && status.state === 'idle') return 'off'
  return DISH_PHASE[status.state]
}

const DEGREE = '\u00b0'

/**
 * The name of a programme. The device's own label wins when it is more than the key or its last segment; else the last
 * segment is spaced out and a trailing temperature gains a degree: `Dishcare.Dishwasher.Program.Eco50` → `Eco 50°`.
 */
export function programDisplayLabel(key: string, provided?: string | null): string {
  const last = key.split('.').pop() ?? key
  if (
    provided !== undefined &&
    provided !== null &&
    provided !== '' &&
    provided !== key &&
    provided !== last
  ) {
    return provided
  }
  if (last.includes(' ') || last.includes(DEGREE)) return last
  const spaced = last.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d+)/g, '$1 $2')
  return spaced.replace(/(\d{2,3})$/, (digits) => {
    const n = Number(digits)
    return n >= 30 && n <= 99 ? `${digits}${DEGREE}` : digits
  })
}

function titleOf(phase: AppliancePhase, running: HeroPhrase, error: string | null): HeroPhrase {
  switch (phase) {
    case 'run':
      return running
    case 'pause':
      return heroPhrase('page.appliance.paused', 'Paused')
    case 'done':
      return heroPhrase('page.appliance.finished', 'Finished')
    case 'off':
      return heroPhrase('page.appliance.off', 'Off')
    case 'idle':
      return heroPhrase('page.appliance.stopped', 'Stopped')
    case 'error':
      return error === null ? heroPhrase('page.appliance.error', 'Error') : heroValue(error)
    case 'unknown':
      return NOT_REPORTED_PHRASE
  }
}

const washing = (): HeroPhrase => heroPhrase('page.appliance.washing', 'Washing')

/** "38 min", "1 h 12". */
function duration(seconds: number): string {
  const m = Math.ceil(seconds / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

const startBlockedOf = (status: DishwasherStatus): HeroPhrase | null =>
  status.doorOpen === true
    ? heroPhrase('page.appliance.doorOpen', 'Door open')
    : status.remoteStartAllowed === false
      ? heroPhrase('page.appliance.remoteStartOff', 'Remote start is not enabled on the machine')
      : null

type Has = (method: string) => boolean

function programOf(
  status: DishwasherStatus,
  phase: AppliancePhase,
  has: Has,
  names: ReadonlyMap<string, string>,
): Draft<HeroPageAppliance>['program'] {
  const selected = status.selectedProgram ?? status.program
  const keys =
    status.availablePrograms.length > 0
      ? status.availablePrograms
      : selected === null
        ? []
        : [selected]
  if (keys.length === 0) return null
  const takes =
    has('setProgram') &&
    status.availablePrograms.length > 1 &&
    (phase === 'idle' || phase === 'done')
  return {
    options: keys.map((id) => ({ id, label: programDisplayLabel(id, names.get(id)) })),
    selected,
    call: takes ? { cap: 'dishwasher', method: 'setProgram', args: {} } : null,
    valueArg: 'program',
  }
}

const COMMANDS: Readonly<
  Record<AppliancePhase, readonly ('start' | 'resume' | 'pause' | 'stop')[]>
> = {
  idle: ['start'],
  done: ['start'],
  off: ['start'],
  error: ['start'],
  run: ['pause', 'stop'],
  pause: ['resume', 'stop'],
  // It may be stopped, running or paused: all are offered, none is the main one.
  unknown: ['start', 'resume', 'pause', 'stop'],
}

function commandsOf(
  phase: AppliancePhase,
  has: Has,
  program: string | null,
): Draft<HeroPageAppliance>['commands'] {
  const main = phase === 'unknown' ? 'normal' : 'primary'
  const cap = 'dishwasher'
  const make = {
    start: () =>
      action(
        'cycle.start',
        program === null
          ? heroPhrase('page.appliance.start', 'Start')
          : heroPhrase('page.appliance.startProgram', 'Start {program}', { program }),
        'play',
        cap,
        'start',
        {},
        main,
      ),
    resume: () =>
      action(
        'cycle.resume',
        heroPhrase('core.dishwasher.cycle.resume', 'Resume'),
        'play',
        cap,
        'resume',
        {},
        main,
      ),
    pause: () =>
      action(
        'cycle.pause',
        heroPhrase('core.dishwasher.cycle.pause', 'Pause'),
        'pause',
        cap,
        'pause',
      ),
    // A cycle that is stopped is lost: it asks.
    stop: () =>
      action(
        'cycle.stop',
        heroPhrase('core.dishwasher.cycle.stop', 'Stop'),
        'square',
        cap,
        'stop',
        {},
        'normal',
        'press',
      ),
  }
  return COMMANDS[phase].filter(has).map((id) => make[id]())
}

function dishwasherPart(input: HeroPageInput): Draft<HeroPageAppliance> {
  const parsed = DishwasherStatusSchema.safeParse(input.slices['dishwasher'])
  const status = parsed.success ? parsed.data : null
  const has: Has = (method) => input.implementedMethods?.['dishwasher']?.includes(method) ?? true
  const phase = status === null ? 'unknown' : dishwasherPhase(status)
  const names = new Map((input.answers.dishwasherPrograms ?? []).map((p) => [p.key, p.name]))
  const program = status === null ? null : programOf(status, phase, has, names)
  const chosen = program?.options.find((o) => o.id === program.selected)?.label ?? null
  const cycle = phase === 'run' || phase === 'pause'
  // Read, and its power alone not reported: nothing to offer. Not read at all: both commands.
  const powered = has('setPower') && (status === null || status.powerOn !== null)
  const delay = status?.delayedStart ?? 0
  return {
    phase,
    title: titleOf(phase, washing(), status?.errorLabel ?? null),
    since: null,
    program,
    commands: commandsOf(phase, has, chosen),
    startBlocked: status === null ? null : startBlockedOf(status),
    startsIn:
      delay > 0 && !cycle
        ? heroPhrase('page.appliance.startsIn', 'Starts in {time}', { time: duration(delay) })
        : null,
    progress: cycle ? (status?.progress ?? null) : null,
    power: powered
      ? {
          on: status?.powerOn ?? null,
          turnOn: action(
            'appliance-power.on',
            heroPhrase('climate.climate.ownPower.turnOn.else', 'Turn on'),
            'power',
            'dishwasher',
            'setPower',
            { on: true },
          ),
          turnOff: action(
            'appliance-power.off',
            heroPhrase('climate.climate.ownPower.turnOff.else', 'Turn off'),
            'power-off',
            'dishwasher',
            'setPower',
            { on: false },
            'normal',
            cycle ? 'off-while-running' : null,
          ),
        }
      : null,
  }
}

function pluggedPart(input: HeroPageInput): Draft<HeroPageAppliance> {
  const read = RunningStateStatusSchema.safeParse(input.slices['running-state'])
  const fed = SwitchStatusSchema.safeParse(input.slices['switch'])
  const running = read.success ? read.data : null
  const power = fed.success ? fed.data : null
  const phase = plugAppliancePhase(running?.running, power?.on)
  const switched =
    power !== null && isKnownChangeTime(power.lastChangedAt) ? power.lastChangedAt : null
  const word =
    running?.phase != null
      ? heroValue(running.phase)
      : input.type === DeviceType.Dryer
        ? heroPhrase('page.appliance.drying', 'Drying')
        : washing()
  return {
    phase,
    title: titleOf(phase, word, null),
    since: phase === 'unknown' ? null : phase === 'off' ? switched : (running?.since ?? switched),
    program: null,
    commands: [],
    startBlocked: null,
    startsIn: null,
    progress: null,
    power: null,
  }
}

export function appliancePart(input: HeroPageInput): Draft<HeroPageParts> {
  return {
    appliance: input.caps.includes('dishwasher') ? dishwasherPart(input) : pluggedPart(input),
  }
}
