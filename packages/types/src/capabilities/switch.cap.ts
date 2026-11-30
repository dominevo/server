import { z } from 'zod'
import {
  method,
  optionalMethod,
  type CapabilityDefinition,
  type InferProvider,
} from './capability-definition.js'
import { DeviceType, DeviceRole } from '../device/device-type.js'
import { SWITCH_SETTABLE_GATE } from './switch-settable.js'

/**
 * Generic on/off switch cap for accessory children (siren, floodlight,
 * spotlight, PIR toggle, chime silencer, autotrack enable, …). The cap
 * owns ONLY the boolean state — driver-specific settings (brightness,
 * sensitivity, schedule, duration) live on the device's own
 * `getSettingsUISchema()` surface.
 */
export const SwitchStatusSchema = z.object({
  /**
   * `null` = the device has never reported its state (a measurement that
   * has not happened is unknown, never `false`).
   */
  on: z.boolean().nullable().meta({ label: 'On' }),
  /** Ms epoch of the last state change. Useful for UI "X minutes ago". */
  lastChangedAt: z.number(),
})

export type SwitchStatus = z.infer<typeof SwitchStatusSchema>

/**
 * What a switch can do, from its provider (`getOptions`). A provider that writes no
 * `getOptions` is a plain on/off switch: the defaults are the old contract.
 *
 * - `supportsSetState: false` — the switch reports its state but cannot be set (a PoE port seen only
 *   through an API key). Its provider refuses `setState`; these surfaces withdraw on/off once the
 *   device ANSWERED this (`switchRefusesSetState`): the device hero, the automation action picker
 *   (`offeredWhen` on `switch.on` / `switch.off` / `switch.toggle`), the default `toggle`, the
 *   HomeKit, Alexa and Google exporters, and `power-source` on a device the switch powers
 *   (`getStatus().switchSettable`, `offeredWhen` on `powerSource.on` / `.off`, `not-settable`). A
 *   read that failed or is pending changes nothing (D315).
 * - `supportsPowerCycle: true` — the device behind the switch can cut and restore its own output in
 *   one native call (a PoE port's power cycle). It has no control of its own: a linked
 *   `power-source.forceRestart` uses it instead of off / wait / on.
 */
export const SwitchOptionsSchema = z.object({
  supportsSetState: z.boolean().default(true),
  supportsPowerCycle: z.boolean().default(false),
})
export type SwitchOptions = z.infer<typeof SwitchOptionsSchema>

/** The options of a provider that did not answer `getOptions`: a plain on/off switch. */
export const SWITCH_DEFAULT_OPTIONS: SwitchOptions = SwitchOptionsSchema.parse({})

export { SWITCH_SETTABLE_GATE, switchRefusesSetState } from './switch-settable.js'

export const switchCapability = {
  name: 'switch',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.Switch, DeviceType.Siren, DeviceType.Light, DeviceType.Fan],
  methods: {
    /** Turn the switch on or off. */
    setState: method(z.object({ deviceId: z.number(), on: z.boolean() }), z.void(), {
      kind: 'mutation',
      // ACTUATION, not administration: governed by the caller's device
      // grant (`selector` + `includeLinked`), never by `isAdmin`. See D403.
      auth: 'protected',
      actions: [
        {
          id: 'switch.on',
          label: 'Turn on',
          phrase: 'Turn on {device}',
          icon: 'power',
          effect: { field: 'on', value: true },
          args: { on: true },
          offeredWhen: SWITCH_SETTABLE_GATE,
        },
        {
          id: 'switch.off',
          label: 'Turn off',
          phrase: 'Turn off {device}',
          icon: 'power-off',
          effect: { field: 'on', value: false },
          args: { on: false },
          offeredWhen: SWITCH_SETTABLE_GATE,
        },
      ],
    }),
    // What the switch can do; absent = a plain on/off switch (SWITCH_DEFAULT_OPTIONS).
    /** The options the switch supports. */
    getOptions: optionalMethod(z.object({ deviceId: z.number() }), SwitchOptionsSchema, {
      auth: 'protected',
    }),
    // A native power cycle, declared by `getOptions().supportsPowerCycle`. No action of its own (no
    // button): `power-source.forceRestart` on a device this switch powers calls it. Same tier
    // as `setState` — it is actuation of the same output.
    /** Power-cycle the device the switch powers. */
    powerCycle: optionalMethod(z.object({ deviceId: z.number() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      notOperatorFacing:
        'a power cycle is the forced restart of the device the switch powers (power-source), never a step of its own',
    }),
    // Optional on the provider type: the one default is installed at
    // native-cap registration (`withDefaultSwitchToggle`) for a driver
    // that does not write its own. No effect — the outcome is the inverse
    // of a state this action does not name, so a scheduler cannot hold it.
    /** Flip the switch to the opposite state. */
    toggle: optionalMethod(z.object({ deviceId: z.number() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'switch.toggle',
          // A toggle leads to the opposite of what the person saw (D1061).
          sideEffects: [{ field: 'on', negate: true }],
          label: 'Toggle',
          phrase: 'Toggle {device}',
          icon: 'toggle-right',
          offeredWhen: SWITCH_SETTABLE_GATE,
        },
      ],
    }),
  },
  events: {
    onStateChanged: {
      data: z.object({
        deviceId: z.number(),
        on: z.boolean().nullable(),
        lastChangedAt: z.number(),
      }),
      notOperatorFacing: 'the `on` state trigger phrases both edges of this change',
    },
  },
  status: {
    schema: SwitchStatusSchema,
    kind: 'command-driven',
  },
  /**
   * Runtime-state slice — the last applied on/off state, mirrored by
   * the kernel. Read via `device.state.switch.value`; UI toggles do
   * not need to re-query the provider after a setState mutation.
   */
  runtimeState: SwitchStatusSchema,
  // A composed switch is a plain on/off switch (its on/off is forwarded): it declares no
  // native power cycle, so a linked forced restart is off / wait / on.
  composedMethods: {
    getOptions: { kind: 'answer', value: SWITCH_DEFAULT_OPTIONS },
    powerCycle: { kind: 'refuse', reason: 'a composed switch has no native power cycle' },
  },

  /**
   * Runtime-state durability: **restored** — device state an operator reads as authoritative; 55 devices, transition-driven.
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
  settings: {
    bindings: [
      {
        kind: 'scalar',
        statusPath: 'on',
        method: 'setState',
        valueArg: 'on',
        field: { label: 'On', kind: 'boolean' },
      },
    ],
  },
  vocabulary: {
    noun: 'Switch',
    order: 1000,
    state: [
      {
        kind: 'boolean',
        field: 'on',
        label: 'On',
        whenTrue: 'When {device} turns on',
        whenFalse: 'When {device} turns off',
        icon: 'power',
      },
    ],
    overrides: {
      byType: {
        [DeviceType.Siren]: {
          actions: {
            'switch.on': {
              label: 'Sound',
              phrase: 'Sound {device}',
              icon: 'siren',
            },
            'switch.off': {
              label: 'Silence',
              phrase: 'Silence {device}',
              icon: 'volume-x',
            },
          },
          state: {
            on: {
              label: 'Sounding',
              whenTrue: 'When {device} starts sounding',
              whenFalse: 'When {device} falls silent',
              icon: 'siren',
            },
          },
        },
        [DeviceType.Light]: {
          actions: {
            'switch.on': { icon: 'lightbulb' },
            'switch.off': { icon: 'lightbulb-off' },
          },
          state: { on: { icon: 'lightbulb' } },
        },
      },
      byRole: {
        [DeviceRole.Siren]: {
          actions: {
            'switch.on': {
              label: 'Sound',
              phrase: 'Sound {device}',
              icon: 'siren',
            },
            'switch.off': {
              label: 'Silence',
              phrase: 'Silence {device}',
              icon: 'volume-x',
            },
          },
          state: {
            on: {
              label: 'Sounding',
              whenTrue: 'When {device} starts sounding',
              whenFalse: 'When {device} falls silent',
              icon: 'siren',
            },
          },
        },
        [DeviceRole.Floodlight]: {
          actions: {
            'switch.on': { icon: 'lightbulb' },
            'switch.off': { icon: 'lightbulb-off' },
          },
          state: { on: { icon: 'lightbulb' } },
        },
        [DeviceRole.Spotlight]: {
          actions: {
            'switch.on': { icon: 'lightbulb' },
            'switch.off': { icon: 'lightbulb-off' },
          },
          state: { on: { icon: 'lightbulb' } },
        },
        [DeviceRole.SwitchLight]: {
          actions: {
            'switch.on': { icon: 'lightbulb' },
            'switch.off': { icon: 'lightbulb-off' },
          },
          state: { on: { icon: 'lightbulb' } },
        },
        [DeviceRole.Chime]: {
          actions: {
            'switch.on': {
              label: 'Enable chime',
              phrase: 'Enable the chime {device}',
              icon: 'bell',
            },
            'switch.off': {
              label: 'Mute chime',
              phrase: 'Mute the chime {device}',
              icon: 'bell-off',
            },
          },
        },
        [DeviceRole.PirSensor]: {
          actions: {
            'switch.on': {
              label: 'Arm PIR',
              phrase: 'Arm the PIR sensor {device}',
              icon: 'radar',
            },
            'switch.off': {
              label: 'Disarm PIR',
              phrase: 'Disarm the PIR sensor {device}',
              icon: 'radar',
            },
          },
        },
        [DeviceRole.Nightvision]: {
          actions: {
            'switch.on': {
              label: 'Night vision on',
              phrase: 'Turn on night vision on {device}',
              icon: 'moon',
            },
            'switch.off': {
              label: 'Night vision off',
              phrase: 'Turn off night vision on {device}',
              icon: 'sun',
            },
          },
        },
        [DeviceRole.PrivacyMask]: {
          actions: {
            'switch.on': {
              label: 'Privacy on',
              phrase: 'Turn on privacy on {device}',
              icon: 'eye-off',
            },
            'switch.off': {
              label: 'Privacy off',
              phrase: 'Turn off privacy on {device}',
              icon: 'eye',
            },
          },
        },
        [DeviceRole.Autotrack]: {
          actions: {
            'switch.on': {
              label: 'Autotrack on',
              phrase: 'Start autotracking on {device}',
              icon: 'crosshair',
            },
            'switch.off': {
              label: 'Autotrack off',
              phrase: 'Stop autotracking on {device}',
              icon: 'crosshair',
            },
          },
        },
        [DeviceRole.Outlet]: {
          actions: {
            'switch.on': { icon: 'plug-zap' },
            'switch.off': { icon: 'plug' },
          },
          state: { on: { icon: 'plug-zap' } },
        },
        [DeviceRole.PoePort]: {
          actions: {
            'switch.on': {
              label: 'Power on',
              phrase: 'Power on {device}',
              icon: 'plug-zap',
            },
            'switch.off': {
              label: 'Power off',
              phrase: 'Power off {device}',
              icon: 'unplug',
            },
          },
          state: {
            on: {
              label: 'Powered',
              whenTrue: 'When {device} is powered',
              whenFalse: 'When {device} loses power',
              icon: 'plug-zap',
            },
          },
        },
      },
    },
  },
} as const satisfies CapabilityDefinition

export type ISwitchProvider = InferProvider<typeof switchCapability>
