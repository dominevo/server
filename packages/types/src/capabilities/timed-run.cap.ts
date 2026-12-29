import { z } from 'zod'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'
import { switchRunLimitOf } from '../device/switch-run-limits.js'

/**
 * timed-run - run a device for a chosen time, then stop it (D993).
 *
 * "Heat for 30 minutes", "run the fountain pump for 2 minutes": the device has
 * no timer of its own, so the hub keeps one. `runFor` turns the device on and
 * records a deadline; `cancel` switches the device off and forgets the deadline,
 * and the device being switched off by hand just forgets it; at the deadline
 * the hub issues the off once.
 *
 * The deadline is DURABLE: it is a row in the records store, so a hub restart
 * neither loses a pending off nor leaves the device running past its time. At
 * boot a deadline already past sends the off once (a failed off is logged, never
 * retried in a loop - D49); a future one is re-armed.
 *
 * It is offered on EVERY device that has a `switch` (and on a pet fountain, which
 * switches its pump): the binding rule is `bindsWhenDeviceHas: ['switch']` (D1097).
 * What a device may be run for, and for how long at most, is the one table of
 * `switchRunLimitOf` by device type and role ({@link timedRunLimitOf}): the maximum
 * is a safety bound, not a preference, so a person's request above it is REFUSED
 * with a typed reason, never clamped. `turnOnFor` - the same deadline, asked for by an
 * automation - cuts the time to it instead (D1315).
 */

export const TimedRunUnitSchema = z.enum(['s', 'min'])
export type TimedRunUnit = z.infer<typeof TimedRunUnitSchema>

/** What a timed run switches: the `switch` cap's `setState` or the fountain's `setPump`. */
export const TimedRunActuatorSchema = z.enum(['switch', 'pet-fountain'])
export type TimedRunActuator = z.infer<typeof TimedRunActuatorSchema>

export interface TimedRunLimit {
  readonly actuator: TimedRunActuator
  /** The longest a single run may last, in seconds. */
  readonly maxSeconds: number
  /** The unit an operator thinks of this device's run in. */
  readonly unit: TimedRunUnit
  /** The one-tap run, in `unit`, until the operator sets this device's own. */
  readonly quickRunDefault: number
}

/**
 * The timed-run limit of ANY device the cap is bound to: the numbers come from
 * the one table (`switchRunLimitOf`), the unit and the actuator from the type.
 * A pet fountain runs its pump and thinks in seconds; every other device is
 * switched through `switch.setState` and thinks in minutes.
 */
export function timedRunLimitOf(
  deviceType: string,
  role: string | null | undefined,
): TimedRunLimit {
  const limit = switchRunLimitOf(deviceType, role)
  if (deviceType === DeviceType.PetFountain) {
    return {
      actuator: 'pet-fountain',
      maxSeconds: limit.maxSeconds,
      unit: 's',
      quickRunDefault: limit.quickRunSeconds,
    }
  }
  return {
    actuator: 'switch',
    maxSeconds: limit.maxSeconds,
    unit: 'min',
    quickRunDefault: limit.quickRunSeconds / 60,
  }
}

const MS_PER_SECOND = 1000
const MS_PER_MINUTE = 60_000

/**
 * Whole units left on an armed run. Minutes and seconds both ceil, and a run
 * that has not expired yet never reads as zero.
 */
export function timedRunRemaining(activeUntil: number, now: number, unit: TimedRunUnit): number {
  const left = activeUntil - now
  if (left <= 0) return 0
  const per = unit === 'min' ? MS_PER_MINUTE : MS_PER_SECOND
  return Math.max(1, Math.ceil(left / per))
}

/** Seconds in a duration of `duration` `unit`. */
export function timedRunSeconds(duration: number, unit: TimedRunUnit): number {
  return unit === 'min' ? duration * 60 : duration
}

/** The longest run of a limit, in the unit the operator thinks of it in. */
export function timedRunMaxIn(limit: TimedRunLimit): number {
  return limit.unit === 'min' ? Math.floor(limit.maxSeconds / 60) : limit.maxSeconds
}

/** One duration, as the one-tap run asks for it. */
export const TimedRunQuickRunSchema = z.object({
  duration: z.number().positive().finite(),
  unit: TimedRunUnitSchema,
})
export type TimedRunQuickRun = z.infer<typeof TimedRunQuickRunSchema>

/**
 * The one-tap run of a device: the duration the operator stored for it, else the
 * type's default, never above the type's maximum. A stored value that is not a
 * usable number is the default (a hand-edited row never breaks the button).
 */
export function timedRunQuickRun(limit: TimedRunLimit, stored: number | null): TimedRunQuickRun {
  const max = timedRunMaxIn(limit)
  const usable = stored !== null && Number.isFinite(stored) && stored > 0 ? stored : null
  return {
    duration: Math.min(usable ?? limit.quickRunDefault, max),
    unit: limit.unit,
  }
}

/** Why a request was not carried out. Typed, so a caller can say it in words. */
export const TimedRunRefusalSchema = z.enum([
  /** The device has no timed run (no switch, and not a pet fountain). */
  'unsupported-device',
  /** Longer than the type's maximum (`maxSeconds` names it). */
  'over-max',
  /** The device did not take the on command; nothing is armed. */
  'command-failed',
])
export type TimedRunRefusal = z.infer<typeof TimedRunRefusalSchema>

export const TimedRunResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), activeUntil: z.number() }),
  z.object({
    ok: z.literal(false),
    reason: TimedRunRefusalSchema,
    /** The type's maximum in seconds; `null` when the device has none. */
    maxSeconds: z.number().nullable(),
  }),
])
export type TimedRunResult = z.infer<typeof TimedRunResultSchema>

/** What {@link timedRunCapability} `turnOnFor` did (D1315). */
export const TimedTurnOnResultSchema = z.object({
  outcome: z.enum([
    /** It was off: it is on now, and its off is armed. */
    'turned-on',
    /** An off was already pending: it is due later now. */
    'restarted',
    /** It was on with no off pending: somebody else's, left alone. */
    'already-on',
  ]),
  /** Epoch ms the off is due; `null` for `already-on`. */
  activeUntil: z.number().nullable(),
})
export type TimedTurnOnResult = z.infer<typeof TimedTurnOnResultSchema>

/** Whether an off was still pending when it was taken over. */
export const TimedOffReleaseSchema = z.object({ released: z.boolean() })
export type TimedOffRelease = z.infer<typeof TimedOffReleaseSchema>

export const TimedRunStatusSchema = z.object({
  /** Epoch ms the pending off is due; `null` while nothing is armed. */
  activeUntil: z.number().nullable(),
  /** Who asked for the run (a user id or an addon id); `null` when nothing is armed or it did not say. */
  requestedBy: z.string().nullable(),
  /**
   * The one-tap run of THIS device: what a "Run" button on any surface starts. `null` when
   * the device is gone or its type has no timed run; a status from before this field
   * existed has none, and a surface falls back to the type's default.
   */
  quickRun: TimedRunQuickRunSchema.nullable(),
  lastFetchedAt: z.number(),
})
export type TimedRunStatus = z.infer<typeof TimedRunStatusSchema>

/** What a surface needs: the unit, the bounds and the type's default. */
export const TimedRunOptionsSchema = z.object({
  unit: TimedRunUnitSchema,
  /** The longest run, in `unit`. */
  maxDuration: z.number(),
  defaultDuration: z.number(),
})
export type TimedRunOptions = z.infer<typeof TimedRunOptionsSchema>

/** The one-tap run duration, in the type's unit; `null` returns to the type's default. */
export const TimedRunSettingsPatchSchema = z.object({
  quickRunDuration: z.number().positive().finite().nullable().optional(),
})
export type TimedRunSettingsPatch = z.infer<typeof TimedRunSettingsPatchSchema>

export const timedRunCapability = {
  name: 'timed-run',
  scope: 'device',
  mode: 'singleton',
  kind: 'wrapper',
  defaultActive: true,
  // A pet fountain by type; every other device by the `switch` it has (D1097).
  deviceTypes: [DeviceType.PetFountain],
  bindsWhenDeviceHas: ['switch'],
  methods: {
    /** The timed-run options of a device. */
    getOptions: method(z.object({ deviceId: z.number().int() }), TimedRunOptionsSchema),
    /**
     * The one-tap run of this device, set from the control next to the Run button. A duration
     * above the type's maximum is REFUSED (thrown), like `runFor`: the maximum is a safety bound.
     */
    setSettings: method(
      z.object({
        deviceId: z.number().int(),
        settings: TimedRunSettingsPatchSchema,
      }),
      z.void(),
      // Same authority as `runFor`: whoever may operate the device may set how long its one tap runs.
      {
        kind: 'mutation',
        auth: 'protected',
        notOperatorFacing:
          'the one-tap duration next to the Run button — a preference, the run itself is runFor',
      },
    ),
    /**
     * Turn the device on and arm its off. A run already armed is replaced (the
     * new deadline wins). Refuses with a typed reason above the type's maximum.
     */
    runFor: method(
      z.object({
        deviceId: z.number().int(),
        duration: z.number().positive().finite(),
        unit: TimedRunUnitSchema,
      }),
      TimedRunResultSchema,
      // ACTUATION, like `switch.setState`: the caller's device grant governs it.
      {
        kind: 'mutation',
        auth: 'protected',
        notOperatorFacing:
          'the Run button and the timers of a device card: a person starting a run; in a menu it is "Turn on" with its "Turn off" option (D1315)',
        spoken: 'Run for a time',
      },
    ),
    /**
     * "Turn on, and off again after `seconds`": what an automation, a link, an action or a
     * scheduler asks for. A device that somebody turned on is left alone.
     *
     * `runFor` is a PERSON's request and always runs; this one reads the device first (D1315):
     *
     *  - off: it is turned on and its off is armed;
     *  - on, with an off already pending: the time starts again;
     *  - on, with none pending: nothing is sent and nothing is armed;
     *  - its state cannot be read: it is turned on and its off is armed, as "Run for" always did.
     *    "Already on" is only said of a device that is KNOWN to be on.
     *
     * A time above the device's maximum is cut to it (and logged): nobody is there to be refused.
     * It THROWS when it could not do what was asked, so the step that called it is traced failed.
     */
    turnOnFor: method(
      z.object({
        deviceId: z.number().int(),
        seconds: z.number().positive().finite(),
      }),
      TimedTurnOnResultSchema,
      {
        kind: 'mutation',
        auth: 'protected',
        notOperatorFacing:
          'how a "Turn on" step with a time runs; the action an operator picks is "Turn on" (D1315)',
        spoken: 'Turn on for a time',
      },
    ),
    /**
     * Forget the pending off and leave the device as it is: whoever asks owes the off from now on.
     * An automation that holds a device until an area is empty takes over a timed run this way,
     * once its own hold is stored. `released` is false when no off was pending any more.
     *
     * D1315.
     */
    releaseOff: method(z.object({ deviceId: z.number().int() }), TimedOffReleaseSchema, {
      kind: 'mutation',
      auth: 'protected',
      notOperatorFacing:
        'an automation taking the switch-off over; an operator picks "Cancel the timer" (D1315)',
    }),
    /** Stop the run: switch the device off (once) and forget the pending off. Nothing armed: nothing is sent. */
    cancel: method(z.object({ deviceId: z.number().int() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'timedRun.cancel',
          label: 'Cancel the timer',
          phrase: 'Cancel the pending switch-off of {device}',
          icon: 'timer-off',
        },
      ],
    }),
  },
  status: { schema: TimedRunStatusSchema, kind: 'push' },
  runtimeState: TimedRunStatusSchema,
  /**
   * Runtime-state durability: **session** - the deadline itself is a row in the
   * records store; the slice is a mirror of it, rewritten at boot.
   */
  durability: 'session',
  history: 'none',
  vocabulary: { noun: 'Timed run', order: 2150 },
} as const satisfies CapabilityDefinition

export type ITimedRunProvider = InferProvider<typeof timedRunCapability>
