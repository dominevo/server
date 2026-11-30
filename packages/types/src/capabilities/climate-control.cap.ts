import { z } from 'zod'
import {
  method,
  type CapabilityDefinition,
  type InferProvider,
  optionalMethod,
} from './capability-definition.js'
import type { CapabilityCustomizeSpec, ScalarCustomizeTarget } from './customize-spec.js'
import { DeviceType } from '../device/device-type.js'
import { readingMeta } from '../units/quantity.js'
/**
 * HVAC / climate control cap. Models the full surface of a HA
 * `climate.*` entity (thermostat, A/C, heat pump, dehumidifier)
 * with a single coherent slice — mode + fan + preset + target +
 * dual-setpoint range + humidity + read-only current readings.
 *
 * Operation modes (`HvacMode`) follow HA's canonical set; not every
 * device supports every mode — the provider rejects unsupported
 * values at runtime. Min/max/step bounds for the setpoint are surfaced
 * via `getOptions` on the provider — they are static per-device hardware
 * properties persisted in the device config blob.
 *
 * `fanMode` / `preset` are free-form strings because device vendors
 * use vastly different vocabularies (`auto`/`low`/`high` vs
 * `quiet`/`normal`/`turbo`; `eco`/`away`/`sleep` vs `home`/`night`).
 * The provider populates `availableFanModes` / `availablePresets`
 * on the slice so the UI renders a closed-list picker.
 *
 * Sub-surface gating paired with `DeviceFeature` flags:
 *   - `ClimateDualSetpoint` — heat_cool dual-target range support
 *   - `ClimateHumidity` — currentHumidity / targetHumidity surfaces
 *   - `ClimateFanMode` — fan-mode selector
 *   - `ClimatePreset` — preset selector
 *   - `ClimateSwingVertical` — vertical louver swing toggle
 *   - `ClimateSwingHorizontal` — horizontal louver swing toggle
 *
 * Swing is modelled as two INDEPENDENT booleans (vertical / horizontal),
 * each actionable on its own and each gated by its own `DeviceFeature`
 * so the UI shows only the axes a given device supports. This is generic
 * — any climate device (not just Gree) can advertise either / both axes.
 */

export const HvacModeSchema = z.enum([
  'off',
  'heat',
  'cool',
  'auto',
  'heat_cool',
  'fan_only',
  'dry',
])
export type HvacMode = z.infer<typeof HvacModeSchema>

/**
 * What the device is DOING right now, as opposed to the mode it is set to
 * (`mode: 'heat'` with the valve shut is `idle`). Optional and nullable: a
 * device that does not say leaves it absent or null, and a consumer reads that
 * as "unknown", never as `idle` (D393).
 */
export const ClimateActionSchema = z.enum(['heating', 'cooling', 'drying', 'fan', 'idle', 'off'])
export type ClimateAction = z.infer<typeof ClimateActionSchema>

export const ClimateControlStatusSchema = z.object({
  /** Active HVAC mode. */
  mode: HvacModeSchema,
  /** What the device is doing now (`heating` while the valve is open, `idle`
   *  at setpoint). Absent or null = the device does not say; never a guess (D393). */
  action: ClimateActionSchema.nullable().optional(),
  /** Available HVAC modes the device accepts. Subset of HvacMode. */
  availableModes: z.array(HvacModeSchema),
  /** Active fan mode (`auto` / `low` / `medium` / `high` / `on` / `off`
   *  / vendor-specific) — empty string when the device has no fan
   *  surface. */
  fanMode: z.string(),
  /** Available fan modes the device accepts. */
  availableFanModes: z.array(z.string()),
  /** Active preset (`eco` / `away` / `sleep` / vendor-specific) —
   *  empty string when no preset is active or the device has no
   *  preset surface. */
  preset: z.string(),
  /** Available presets the device accepts. */
  availablePresets: z.array(z.string()),
  /** Single setpoint in Celsius. Used by single-target modes
   *  (heat / cool / dry). Null when the device is in a range mode
   *  (`heat_cool`) or has no setpoint at all (`fan_only`/`off`). */
  target: z.number().nullable().meta(readingMeta('temperature')),
  /** Upper bound of the dual setpoint in Celsius. Populated only
   *  in `heat_cool` mode. */
  targetHigh: z.number().nullable().meta(readingMeta('temperature')),
  /** Lower bound of the dual setpoint in Celsius. Populated only
   *  in `heat_cool` mode. */
  targetLow: z.number().nullable().meta(readingMeta('temperature')),
  /** Target relative humidity (0..100). Null when the device has no
   *  humidity control. */
  targetHumidity: z.number().min(0).max(100).nullable().meta(readingMeta('humidity')),
  /** Current measured temperature in Celsius. Read-only — pushed by
   *  the device's internal sensor. */
  currentTemp: z.number().nullable().meta(readingMeta('temperature')),
  /** Current measured relative humidity (0..100). Read-only. */
  currentHumidity: z.number().min(0).max(100).nullable().meta(readingMeta('humidity')),
  /** Vertical louver swing on/off. Null when the device has no vertical
   *  swing surface (gate with `DeviceFeature.ClimateSwingVertical`). */
  swingVertical: z.boolean().nullable(),
  /** Horizontal louver swing on/off. Null when the device has no
   *  horizontal swing surface (gate with `DeviceFeature.ClimateSwingHorizontal`). */
  swingHorizontal: z.boolean().nullable(),
  /** Lowest setpoint the device accepts, Celsius. Absent / null = not reported. */
  minTemp: z.number().nullable().optional().meta(readingMeta('temperature')),
  /** Highest setpoint the device accepts, Celsius. Absent / null = not reported. */
  maxTemp: z.number().nullable().optional().meta(readingMeta('temperature')),
  /** Setpoint granularity, Celsius (0.5, 1). Absent / null = not reported. */
  tempStep: z.number().positive().nullable().optional().meta(readingMeta('temperature')),
  /**
   * The last non-off mode the device reported. Kept by the device-state mirror on every
   * write (providers never set it), so "turn on" can return to it. Absent until the device
   * has reported a running mode.
   */
  lastActiveMode: HvacModeSchema.exclude(['off']).optional(),
  /** Ms epoch when the slice was last updated (push or command). */
  lastFetchedAt: z.number(),
})

export type ClimateControlStatus = z.infer<typeof ClimateControlStatusSchema>

/**
 * Linked room sensor (Customize): the OPERATOR may replace the thermostat's own
 * `currentTemp` / `currentHumidity` with a sensor in the room. Never linked on
 * its own (D356). Once linked it ALWAYS replaces the native value, a null
 * native included — the operator chose the better reading.
 */
const CLIMATE_CUSTOMIZE_DEVICE_TYPES = [DeviceType.Climate] as const

function roomSensorTarget(
  id: 'room-temperature' | 'room-humidity',
  path: 'currentTemp' | 'currentHumidity',
): ScalarCustomizeTarget {
  return {
    id,
    cardinality: 'scalar',
    vocabulary: { cap: 'climate-control', stateField: path },
    deviceTypes: CLIMATE_CUSTOMIZE_DEVICE_TYPES,
    apply: 'replace',
    path,
    sources: [{ kind: 'numeric', transforms: [{ kind: 'identity' }] }],
    sourceReport: { status: 'assignment-status' },
  }
}

const CLIMATE_CONTROL_TARGETS: readonly ScalarCustomizeTarget[] = [
  roomSensorTarget('room-temperature', 'currentTemp'),
  roomSensorTarget('room-humidity', 'currentHumidity'),
]

const climateControlCustomize = {
  version: 1,
  overridable: CLIMATE_CONTROL_TARGETS.map((target) => ({ path: target.path, by: target.id })),
  targets: CLIMATE_CONTROL_TARGETS,
} as const satisfies CapabilityCustomizeSpec

export const climateControlCapability = {
  name: 'climate-control',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.Climate],
  power: {
    kind: 'mode',
    field: 'mode',
    offValue: 'off',
    set: 'setMode',
    lastField: 'lastActiveMode',
  },
  methods: {
    /** Set the HVAC mode (off, heat, cool, auto, ...). */
    setMode: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        mode: HvacModeSchema,
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'climate.off',
            label: 'Climate off',
            phrase: 'Turn off {device}',
            icon: 'power-off',
            effect: { field: 'mode', value: 'off' },
            args: { mode: 'off' },
          },
          {
            id: 'climate.heat',
            label: 'Heat',
            phrase: 'Set {device} to heat',
            icon: 'flame',
            effect: { field: 'mode', value: 'heat' },
            args: { mode: 'heat' },
          },
          {
            id: 'climate.cool',
            label: 'Cool',
            phrase: 'Set {device} to cool',
            icon: 'snowflake',
            effect: { field: 'mode', value: 'cool' },
            args: { mode: 'cool' },
          },
          {
            id: 'climate.auto',
            label: 'Climate auto',
            phrase: 'Set {device} to automatic',
            icon: 'thermometer',
            effect: { field: 'mode', value: 'auto' },
            args: { mode: 'auto' },
          },
          {
            id: 'climate.mode',
            label: 'Set mode',
            phrase: 'Set {device} to {mode}',
            icon: 'thermometer',
            effect: { field: 'mode', fromArg: 'mode' },
            openArgs: [
              {
                key: 'mode',
                label: 'Mode',
                offer: {
                  kind: 'enum',
                  values: [
                    { value: 'off', label: 'Off' },
                    { value: 'heat', label: 'Heat' },
                    { value: 'cool', label: 'Cool' },
                    { value: 'auto', label: 'Automatic' },
                    {
                      value: 'heat_cool',
                      label: 'Heat and cool',
                    },
                    {
                      value: 'fan_only',
                      label: 'Fan only',
                    },
                    { value: 'dry', label: 'Dry' },
                  ],
                },
              },
            ],
          },
        ],
      },
    ),
    /** Set the target temperature. */
    setTarget: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        target: z.number(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'climate.target',
            label: 'Set temperature',
            phrase: 'Set {device} to {target}',
            icon: 'thermometer',
            effect: { field: 'target', fromArg: 'target' },
            openArgs: [
              {
                key: 'target',
                label: 'Temperature',
                offer: { kind: 'number', step: 0.5, unit: '°C' },
              },
            ],
          },
        ],
      },
    ),
    /** Set the low and high target temperatures for auto mode. */
    setTargetRange: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        targetLow: z.number(),
        targetHigh: z.number(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'climate.targetRange',
            label: 'Set temperature range',
            phrase: 'Keep {device} between {targetLow} and {targetHigh}',
            icon: 'thermometer',
            effect: { field: 'targetLow', fromArg: 'targetLow' },
            sideEffects: [{ field: 'targetHigh', fromArg: 'targetHigh' }],
            openArgs: [
              {
                key: 'targetLow',
                label: 'Lowest',
                offer: { kind: 'number', step: 0.5, unit: '°C' },
              },
              {
                key: 'targetHigh',
                label: 'Highest',
                offer: { kind: 'number', step: 0.5, unit: '°C' },
              },
            ],
          },
        ],
      },
    ),
    /** Set the target humidity, 0 to 100. */
    setTargetHumidity: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        targetHumidity: z.number().min(0).max(100),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'climate.targetHumidity',
            label: 'Set humidity',
            phrase: 'Set the humidity target of {device} to {targetHumidity}',
            icon: 'droplets',
            effect: { field: 'targetHumidity', fromArg: 'targetHumidity' },
            openArgs: [
              {
                key: 'targetHumidity',
                label: 'Humidity',
                offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
              },
            ],
          },
        ],
      },
    ),
    /** Set the fan mode. */
    setFanMode: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        fanMode: z.string().min(1),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'climate.fanMode',
            label: 'Set fan mode',
            phrase: 'Set the fan of {device} to {fanMode}',
            icon: 'fan',
            effect: { field: 'fanMode', fromArg: 'fanMode' },
            openArgs: [
              {
                key: 'fanMode',
                label: 'Fan mode',
                offer: {
                  kind: 'dynamic',
                  from: 'status',
                  field: 'availableFanModes',
                },
              },
            ],
          },
        ],
      },
    ),
    /** Set the climate preset. */
    setPreset: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        preset: z.string().min(1),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'climate.preset',
            label: 'Set preset',
            phrase: 'Set {device} to preset {preset}',
            icon: 'list',
            effect: { field: 'preset', fromArg: 'preset' },
            openArgs: [
              {
                key: 'preset',
                label: 'Preset',
                offer: {
                  kind: 'dynamic',
                  from: 'status',
                  field: 'availablePresets',
                },
              },
            ],
          },
        ],
      },
    ),
    /** Turn vertical swing on or off. */
    setSwingVertical: optionalMethod(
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
            id: 'climate.swingVerticalOn',
            label: 'Vertical swing on',
            phrase: 'Start the vertical swing of {device}',
            icon: 'move-vertical',
            effect: { field: 'swingVertical', value: true },
            args: { on: true },
          },
          {
            id: 'climate.swingVerticalOff',
            label: 'Vertical swing off',
            phrase: 'Stop the vertical swing of {device}',
            icon: 'move-vertical',
            effect: { field: 'swingVertical', value: false },
            args: { on: false },
          },
        ],
      },
    ),
    /** Turn horizontal swing on or off. */
    setSwingHorizontal: optionalMethod(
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
            id: 'climate.swingHorizontalOn',
            label: 'Horizontal swing on',
            phrase: 'Start the horizontal swing of {device}',
            icon: 'move-horizontal',
            effect: { field: 'swingHorizontal', value: true },
            args: { on: true },
          },
          {
            id: 'climate.swingHorizontalOff',
            label: 'Horizontal swing off',
            phrase: 'Stop the horizontal swing of {device}',
            icon: 'move-horizontal',
            effect: { field: 'swingHorizontal', value: false },
            args: { on: false },
          },
        ],
      },
    ),
  },
  status: {
    schema: ClimateControlStatusSchema,
    kind: 'push',
  },
  /**
   * Runtime-state slice — mirrored by the kernel. UI thermostats read
   * the full slice via `device.state.climate-control.value` and refresh
   * on every push without re-querying the provider.
   */
  runtimeState: ClimateControlStatusSchema,
  customize: climateControlCustomize,

  /**
   * Runtime-state durability: **session** — as `brightness`; `currentTemp` moves continuously and is re-published on connect.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'restored',
  restoredStateFields: ['lastActiveMode'],
  /**
   * History (D850): recorded series. Celsius by contract; setpoints keep every change (`minIntervalMs: 0`).
   */
  history: {
    primary: 'currentTemp',
    priority: 70,
    fields: {
      mode: { kind: 'enum' },
      currentTemp: { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1 },
      currentHumidity: { kind: 'gauge', unit: '%', deadband: 0.5 },
      target: { group: 'temperature', kind: 'gauge', unit: '°C', minIntervalMs: 0 },
      targetHigh: { group: 'target-range', kind: 'gauge', unit: '°C', minIntervalMs: 0 },
      targetLow: { group: 'target-range', kind: 'gauge', unit: '°C', minIntervalMs: 0 },
    },
  },
  vocabulary: {
    noun: 'Climate',
    order: 1070,
    state: [
      {
        kind: 'enum',
        field: 'mode',
        label: 'Mode',
        values: [
          {
            value: 'off',
            label: 'Off',
            phrase: 'When {device} turns off',
          },
          {
            value: 'heat',
            label: 'Heat',
            phrase: 'When {device} starts heating',
          },
          {
            value: 'cool',
            label: 'Cool',
            phrase: 'When {device} starts cooling',
          },
          { value: 'auto', label: 'Automatic' },
          { value: 'heat_cool', label: 'Heat and cool' },
          { value: 'fan_only', label: 'Fan only' },
          { value: 'dry', label: 'Dry' },
        ],
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'currentTemp',
        quantity: 'the temperature',
        label: 'Temperature',
        unit: '°C',
        icon: 'thermometer',
      },
      {
        kind: 'numeric',
        field: 'currentHumidity',
        quantity: 'the humidity',
        label: 'Humidity',
        unit: '%',
        icon: 'droplets',
      },
      {
        kind: 'numeric',
        field: 'target',
        quantity: 'the set temperature',
        label: 'Set temperature',
        unit: '°C',
        icon: 'thermometer',
      },
    ],
  },
} as const satisfies CapabilityDefinition

export type IClimateControlProvider = InferProvider<typeof climateControlCapability>
