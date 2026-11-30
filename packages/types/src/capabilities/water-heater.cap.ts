import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'
import { readingMeta } from '../units/quantity.js'
/**
 * Water heater / boiler cap. Models HA `water_heater.*` entities — a
 * climate-family actuator with a target temperature, an operation-mode
 * selector (`eco` / `electric` / `gas` / `heat_pump` / `high_demand` /
 * `performance` / `off`), and an optional away-mode toggle.
 *
 * The slice carries the current + target temperature, the active
 * operation mode (HA's `state`) and its available set (HA's
 * `operation_list`), the away flag (HA `away_mode` 'on'/'off' → bool,
 * null when unsupported), plus the `min_temp` / `max_temp` bounds.
 *
 * Providers populate only what the hardware reports — temperature and
 * away fields stay null when the device has no such surface.
 */

export const WaterHeaterStatusSchema = z.object({
  /** Current measured temperature. Null when not reported. */
  currentTemp: z.number().nullable().meta(readingMeta('temperature')),
  /** Target temperature setpoint. Null when no setpoint surface. */
  targetTemp: z.number().nullable().meta(readingMeta('temperature')),
  /** Active operation mode = HA `state` (`eco` / `electric` / `gas` /
   *  `heat_pump` / `high_demand` / `performance` / `off`). Null when the
   *  device reports an unknown state. */
  operationMode: z.string().nullable(),
  /** Available operation modes = HA `operation_list`. */
  availableModes: z.array(z.string()),
  /** Away mode (HA `away_mode` 'on'/'off' → bool). Null when the device
   *  has no away surface. */
  away: z.boolean().nullable(),
  /** HA `min_temp` attribute. Null when not reported. */
  minTemp: z.number().nullable().meta(readingMeta('temperature')),
  /** HA `max_temp` attribute. Null when not reported. */
  maxTemp: z.number().nullable().meta(readingMeta('temperature')),
  /**
   * The last operation mode other than `off` the device reported. Kept by the device-state
   * mirror on every write (providers never set it), so "turn on" can return to it.
   */
  lastActiveMode: z.string().optional(),
  /** Ms epoch when the slice was last updated. */
  lastChangedAt: z.number(),
})

export type WaterHeaterStatus = z.infer<typeof WaterHeaterStatusSchema>

export const waterHeaterCapability = {
  name: 'water-heater',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.WaterHeater],
  power: {
    kind: 'mode',
    field: 'operationMode',
    offValue: 'off',
    set: 'setOperationMode',
    lastField: 'lastActiveMode',
  },
  methods: {
    /** Set the water heater operation mode. */
    setOperationMode: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        mode: z.string().min(1),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'waterHeater.off',
            label: 'Water heater off',
            phrase: 'Turn off {device}',
            icon: 'power-off',
            effect: { field: 'operationMode', value: 'off' },
            args: { mode: 'off' },
          },
          {
            id: 'waterHeater.mode',
            label: 'Set mode',
            phrase: 'Set {device} to {mode}',
            icon: 'list',
            effect: { field: 'operationMode', fromArg: 'mode' },
            openArgs: [
              {
                key: 'mode',
                label: 'Mode',
                offer: {
                  kind: 'dynamic',
                  from: 'status',
                  field: 'availableModes',
                },
              },
            ],
          },
        ],
      },
    ),
    /** Turn away mode on or off. */
    setAway: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        on: z.boolean(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'waterHeater.awayOn',
            label: 'Water heater away on',
            phrase: 'Put {device} in away mode',
            icon: 'plane',
            effect: { field: 'away', value: true },
            args: { on: true },
          },
          {
            id: 'waterHeater.awayOff',
            label: 'Water heater away off',
            phrase: 'Take {device} out of away mode',
            icon: 'house',
            effect: { field: 'away', value: false },
            args: { on: false },
          },
        ],
      },
    ),
    /** Set the target water temperature. */
    setTargetTemp: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        temp: z.number().finite(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'waterHeater.target',
            label: 'Set temperature',
            phrase: 'Heat the water of {device} to {temp}',
            icon: 'thermometer',
            effect: { field: 'targetTemp', fromArg: 'temp' },
            openArgs: [
              {
                key: 'temp',
                label: 'Temperature',
                offer: { kind: 'number', step: 1, unit: '°C' },
              },
            ],
          },
        ],
      },
    ),
  },
  status: {
    schema: WaterHeaterStatusSchema,
    kind: 'push',
  },
  /**
   * Runtime-state slice — mirrored by the kernel. UI controls watch the
   * slice for live temperature / mode / away changes.
   */
  runtimeState: WaterHeaterStatusSchema,

  /**
   * Runtime-state durability: **session** — as `climate-control`.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'restored',
  restoredStateFields: ['lastActiveMode'],
  /**
   * History (D850): recorded series. The schema carries no unit; providers publish Celsius. Setpoint keeps every change.
   */
  history: {
    fields: {
      away: { kind: 'boolean' },
      currentTemp: { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.5 },
      targetTemp: { group: 'temperature', kind: 'gauge', unit: '°C', minIntervalMs: 0 },
    },
  },
  vocabulary: {
    noun: 'Water heater',
    order: 1100,
    state: [
      {
        kind: 'numeric',
        field: 'currentTemp',
        quantity: 'the water temperature',
        label: 'Water temperature',
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'boolean',
        field: 'away',
        label: 'Away mode',
        whenTrue: 'When {device} goes into away mode',
        whenFalse: 'When {device} leaves away mode',
        icon: 'plane',
      },
      {
        kind: 'value',
        field: 'operationMode',
        label: 'Mode',
        offer: { kind: 'dynamic', from: 'status', field: 'availableModes' },
        icon: 'list',
      },
    ],
  },
} as const satisfies CapabilityDefinition

export type IWaterHeaterProvider = InferProvider<typeof waterHeaterCapability>
