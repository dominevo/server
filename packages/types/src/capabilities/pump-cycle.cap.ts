import { z } from 'zod'
import { DeviceType } from '../device/device-type.js'
import { readingMeta } from '../units/quantity.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
/**
 * The on/off duty cycle of a pet fountain's pump. Some models run the pump
 * continuously and have nothing to configure; others can alternate a run time
 * and a rest time. That is model-specific, so it is its own optional cap on the
 * fountain device: a fountain without cycle entities simply never composes it
 * (planning#366), and the `pet-fountain` cap stays the model-independent core.
 *
 * Like `pet-fountain` it has no native vendor provider: an operator BUILDS the
 * cycle from loose entities (a cycle switch and two number boxes) and every
 * method is a forward to one source entity (D659, D967). Durations are stored
 * in SECONDS (D944); a number box that cannot be read back leaves them `null`
 * — unknown, never zero (D393).
 */

export const PumpCycleStatusSchema = z.object({
  /** True when the pump works on the on/off cycle, false when it runs continuously. Null while unknown. */
  enabled: z.boolean().nullable(),
  /** How long the pump runs per cycle, in seconds. Null while unknown. */
  onTime: z.number().min(0).nullable().meta(readingMeta('duration')),
  /** How long the pump rests per cycle, in seconds. Null while unknown. */
  offTime: z.number().min(0).nullable().meta(readingMeta('duration')),
  /** Ms epoch when the slice was last refreshed. */
  lastFetchedAt: z.number(),
})

export type PumpCycleStatus = z.infer<typeof PumpCycleStatusSchema>

const DeviceIdSchema = z.number().int().nonnegative()
const MinutesSchema = z.number().int().min(0)

export const pumpCycleCapability = {
  name: 'pump-cycle',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.PetFountain],
  methods: {
    /** Switch the on/off duty cycle on or off (off = the pump runs continuously). */
    setEnabled: method(z.object({ deviceId: DeviceIdSchema, on: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'pumpCycle.on',
          effect: { field: 'enabled', value: true },
          label: 'Pump cycle on',
          phrase: 'Run the pump of {device} on its on/off cycle',
          icon: 'timer',
          args: { on: true },
        },
        {
          id: 'pumpCycle.off',
          effect: { field: 'enabled', value: false },
          label: 'Pump cycle off',
          phrase: 'Run the pump of {device} continuously',
          icon: 'timer-off',
          args: { on: false },
        },
      ],
    }),
    /** Set how many minutes the pump runs per cycle. */
    setOnMinutes: method(z.object({ deviceId: DeviceIdSchema, minutes: MinutesSchema }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'pumpCycle.onMinutes',
          label: 'Set pump run time',
          phrase: 'Set the pump of {device} to run {minutes} minutes per cycle',
          icon: 'timer',
          // The arg is in minutes, the slice in seconds.
          effect: { field: 'onTime', fromArg: 'minutes', scale: 60 },
          openArgs: [
            {
              key: 'minutes',
              label: 'Minutes',
              offer: { kind: 'number', min: 0, step: 1, unit: 'min' },
            },
          ],
        },
      ],
    }),
    /** Set how many minutes the pump rests per cycle. */
    setOffMinutes: method(
      z.object({ deviceId: DeviceIdSchema, minutes: MinutesSchema }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'pumpCycle.offMinutes',
            label: 'Set pump rest time',
            phrase: 'Set the pump of {device} to rest {minutes} minutes per cycle',
            icon: 'timer-off',
            // The arg is in minutes, the slice in seconds.
            effect: { field: 'offTime', fromArg: 'minutes', scale: 60 },
            openArgs: [
              {
                key: 'minutes',
                label: 'Minutes',
                offer: { kind: 'number', min: 0, step: 1, unit: 'min' },
              },
            ],
          },
        ],
      },
    ),
  },
  status: {
    schema: PumpCycleStatusSchema,
    kind: 'push',
  },
  /** Runtime-state slice — mirrored by the kernel; the hero card reads it whole. */
  runtimeState: PumpCycleStatusSchema,

  /**
   * Runtime-state durability: **session** — live appliance state re-published on connect.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'session',
  /** History (D850): a duty-cycle setting is not a series worth recording. */
  history: 'none',
  vocabulary: {
    noun: 'Pump cycle',
    order: 2050,
    state: [
      {
        kind: 'boolean',
        field: 'enabled',
        label: 'Pump cycle',
        whenTrue: 'When {device} starts running its pump on a cycle',
        whenFalse: 'When {device} runs its pump continuously',
        icon: 'timer',
      },
    ],
  },
} as const satisfies CapabilityDefinition

export type IPumpCycleProvider = InferProvider<typeof pumpCycleCapability>
