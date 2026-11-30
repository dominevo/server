import { z } from 'zod'
import { type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { DeviceType, DeviceRole } from '../device/device-type.js'
/**
 * Generic boolean sensor — last-resort fallback when no domain-
 * specific binary cap fits (Home Assistant `binary_sensor` without a
 * known `device_class`, or a domain we haven't typed yet). Pure
 * pass-through: just the bool + timestamp. Push-driven.
 *
 * Prefer the typed alternatives (`contact`, `flood`, `smoke`,
 * `carbon-monoxide`, `gas`, `tamper`, `vibration`, `connectivity`,
 * `motion`) when the semantics match — export adapters render those
 * with the right HomeKit / Alexa display category.
 */
export const BinaryStatusSchema = z.object({
  on: z.boolean().meta({ label: 'On' }),
  /** Ms epoch of the last transition. 0 if never observed. */
  lastChangedAt: z.number(),
})

export type BinaryStatus = z.infer<typeof BinaryStatusSchema>

export const binaryCapability = {
  name: 'binary',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.Sensor],
  methods: {},
  status: {
    schema: BinaryStatusSchema,
    kind: 'push',
  },
  runtimeState: BinaryStatusSchema,

  /**
   * Runtime-state durability: **restored** — transition-driven sensor state; the restored value gives the boot comparison.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'restored',
  /**
   * History (D850): recorded series.
   */
  history: {
    fields: {
      on: { kind: 'boolean' },
    },
  },
  /** Clock fields: written, but excluded from the compare that decides
   *  whether persisting is worth a SQLite commit. */
  volatileStateFields: ['lastChangedAt'],
  vocabulary: {
    noun: 'Binary sensor',
    order: 5020,
    state: [
      {
        kind: 'boolean',
        field: 'on',
        label: 'On',
        whenTrue: 'When {device} turns active',
        whenFalse: 'When {device} turns inactive',
        icon: 'toggle-right',
      },
    ],
    overrides: {
      byRole: {
        [DeviceRole.MotionSensor]: {
          state: {
            on: {
              label: 'Motion',
              whenTrue: 'When {device} detects motion',
              whenFalse: 'When motion clears on {device}',
              icon: 'activity',
            },
          },
        },
        [DeviceRole.ContactSensor]: {
          state: {
            on: {
              label: 'Open',
              whenTrue: 'When {device} opens',
              whenFalse: 'When {device} closes',
              icon: 'door-open',
            },
          },
        },
        [DeviceRole.LeakSensor]: {
          state: {
            on: {
              label: 'Leak',
              whenTrue: 'When {device} detects a leak',
              whenFalse: 'When {device} is dry again',
              icon: 'droplets',
            },
          },
        },
        [DeviceRole.SmokeSensor]: {
          state: {
            on: {
              label: 'Smoke',
              whenTrue: 'When {device} detects smoke',
              whenFalse: 'When smoke clears on {device}',
              icon: 'alarm-smoke',
            },
          },
        },
        [DeviceRole.COSensor]: {
          state: {
            on: {
              label: 'Carbon monoxide',
              whenTrue: 'When {device} detects carbon monoxide',
              whenFalse: 'When the carbon monoxide clears on {device}',
              icon: 'cloud-alert',
            },
          },
        },
        [DeviceRole.GasSensor]: {
          state: {
            on: {
              label: 'Gas',
              whenTrue: 'When {device} detects gas',
              whenFalse: 'When the gas clears on {device}',
              icon: 'flame',
            },
          },
        },
        [DeviceRole.TamperSensor]: {
          state: {
            on: {
              label: 'Tampered',
              whenTrue: 'When {device} is tampered with',
              whenFalse: 'When the tamper alert on {device} clears',
              icon: 'shield-alert',
            },
          },
        },
        [DeviceRole.VibrationSensor]: {
          state: {
            on: {
              label: 'Vibration',
              whenTrue: 'When {device} vibrates',
              whenFalse: 'When {device} is still again',
              icon: 'vibrate',
            },
          },
        },
        [DeviceRole.ConnectivitySensor]: {
          state: {
            on: {
              label: 'Connected',
              whenTrue: 'When {device} connects',
              whenFalse: 'When {device} disconnects',
              icon: 'wifi',
            },
          },
        },
        [DeviceRole.SoundSensor]: {
          state: {
            on: {
              label: 'Sound',
              whenTrue: 'When {device} hears a sound',
              whenFalse: 'When {device} is quiet again',
              icon: 'ear',
            },
          },
        },
        [DeviceRole.BatterySensor]: {
          state: {
            on: {
              label: 'Battery low',
              whenTrue: 'When the battery of {device} runs low',
              whenFalse: 'When the battery of {device} is fine again',
              icon: 'battery-low',
            },
          },
        },
        [DeviceRole.BinaryHelper]: {
          state: {
            on: {
              label: 'On',
              whenTrue: 'When {device} turns on',
              whenFalse: 'When {device} turns off',
              icon: 'toggle-right',
            },
          },
        },
      },
    },
  },
} as const satisfies CapabilityDefinition

export type IBinaryProvider = InferProvider<typeof binaryCapability>
