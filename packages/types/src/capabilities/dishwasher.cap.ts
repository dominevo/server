import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'
import { readingMeta } from '../units/quantity.js'
/**
 * Smart-dishwasher cap — program lifecycle, door / remote-start gates and
 * common program options. Salt and rinse aid are NOT here: they are items of
 * the device's `consumables` cap, like every other device's (D915).
 *
 * Sources: native Bosch Home Connect (`dishwasher` device type). Reusable
 * by any integration that exposes the same program / option surface.
 *
 * `kind: 'poll'` — cloud REST APIs typically have no push channel; the
 * provider refreshes the slice on an interval and eagerly after commands.
 *
 * UNKNOWN IS NOT OFF. Every field the appliance reports separately is
 * nullable: `null` means "not known right now" (the appliance has not said,
 * the link is down, or the description does not carry it) and is never
 * rendered or exported as `false` / `0`. `availability` says why.
 */

export const DishwasherStateSchema = z.enum([
  'idle',
  'running',
  'paused',
  'finished',
  'error',
  'unavailable',
])
export type DishwasherState = z.infer<typeof DishwasherStateSchema>

/**
 * The appliance's own operation state, uncollapsed. `state` above is the coarse
 * view for compact surfaces; this is what the appliance said.
 */
export const DishwasherOperationStateSchema = z.enum([
  'Inactive',
  'Ready',
  'DelayedStart',
  'Run',
  'Pause',
  'ActionRequired',
  'Finished',
  'Error',
  'Aborting',
])
export type DishwasherOperationState = z.infer<typeof DishwasherOperationStateSchema>

/**
 * Why fields may be `null`:
 *  - `available`           — the link is up and the description is loaded;
 *  - `offline`             — the local link is down (values are unknown, not last-known);
 *  - `description-missing` — the link is up but the appliance's description could not
 *                            be loaded, so its values cannot be decoded.
 */
export const DishwasherAvailabilitySchema = z.enum(['available', 'offline', 'description-missing'])
export type DishwasherAvailability = z.infer<typeof DishwasherAvailabilitySchema>

export const DishwasherStatusSchema = z.object({
  availability: DishwasherAvailabilitySchema,
  /** Coarse state for compact surfaces; `unavailable` whenever the appliance state is not known. */
  state: DishwasherStateSchema,
  /** The appliance's operation state as reported; null when not known. */
  operationState: DishwasherOperationStateSchema.nullable(),
  /** Feature key of the ACTIVE (running) program, or null when none runs / not known. */
  program: z.string().nullable(),
  /** Feature key of the SELECTED program (what Start would run), or null when none / not known. */
  selectedProgram: z.string().nullable(),
  /** Feature keys of the programs the appliance currently offers — drives the UI selector. */
  availablePrograms: z.array(z.string()),
  /** Seconds remaining on the active cycle, or null when not running / not known. */
  remaining: z.number().int().nonnegative().nullable().meta(readingMeta('duration')),
  /** Seconds the delayed start is set to (time until the cycle starts), or null. */
  delayedStart: z.number().int().nonnegative().nullable().meta(readingMeta('duration')),
  /** Cycle completion 0..100, or null when not applicable. */
  progress: z.number().min(0).max(100).nullable().meta(readingMeta('percentage')),
  /** True when the door is reported open; null when the door state is not known. */
  doorOpen: z.boolean().nullable(),
  /** True when the door is latched (locked) during a cycle; null when not reported. */
  doorLocked: z.boolean().nullable(),
  /** True when remote start is allowed (door closed, power on, etc.); null when not known. */
  remoteStartAllowed: z.boolean().nullable(),
  /** True when the appliance accepts remote control now; null when not known. */
  remoteControlActive: z.boolean().nullable(),
  /** True while somebody operates the appliance at its panel; null when not reported. */
  localControlActive: z.boolean().nullable(),
  /** Main power / switched-on state; null when not known. */
  powerOn: z.boolean().nullable(),
  /** The raw power state (`On`, `Off`, `Standby`, …); null when not known. */
  powerState: z.string().nullable(),
  /**
   * True while the appliance asks for its filter to be cleaned (smart-filter, filter-system or
   * combined care-and-filter reminder raised); false when every such reminder reads clear; null
   * when none is reported. A cleared reminder is not an unknown one.
   */
  filterCleaningDue: z.boolean().nullable(),
  /** True while the machine-care (descaling / cleaning-program) reminder is raised; false when clear; null when not reported. */
  machineCareDue: z.boolean().nullable(),
  /** Program runs left before the machine-care reminder is due; null when the appliance does not say. */
  machineCareRemainingRuns: z.number().int().nonnegative().nullable().meta(readingMeta('count')),
  /** Option states: null when the appliance does not expose the option or has not said. */
  halfLoad: z.boolean().nullable(),
  hygienePlus: z.boolean().nullable(),
  /** Extra dry option when the appliance exposes it. */
  extraDry: z.boolean().nullable(),
  /** Intensive zone (lower basket) when the appliance exposes it. */
  intensiveZone: z.boolean().nullable(),
  /** VarioSpeed / VarioSpeed+ when the appliance exposes it. */
  varioSpeedPlus: z.boolean().nullable(),
  /** Child lock (controls disabled on the appliance); null when not known. */
  childLock: z.boolean().nullable(),
  /** Feature keys of the events currently raised (salt low, rinse aid low, program finished, …). */
  activeEvents: z.array(z.string()),
  /** Numeric error code when the appliance reports one; null otherwise. */
  errorCode: z.number().nullable().meta(readingMeta('none')),
  /** Name of the raised alert-level event while the appliance is in error; null otherwise. */
  errorLabel: z.string().nullable(),
  /** Ms epoch of the last value received from the appliance; 0 = never. */
  lastFetchedAt: z.number(),
})

export type DishwasherStatus = z.infer<typeof DishwasherStatusSchema>

const DeviceIdSchema = z.number().int().nonnegative()

/** A value a program option or setting can take. */
export const DishwasherValueSchema = z.union([z.boolean(), z.string(), z.number()])
export type DishwasherValue = z.infer<typeof DishwasherValueSchema>

export const DishwasherAccessSchema = z.enum([
  'none',
  'read',
  'readWrite',
  'writeOnly',
  'readStatic',
])
export type DishwasherAccess = z.infer<typeof DishwasherAccessSchema>

/**
 * One option or setting the appliance declares, with the constraints its description
 * gives. A `readWrite` descriptor that is `available` is what `setOption` accepts.
 */
export const DishwasherOptionDescriptorSchema = z.object({
  /** Feature key (`Dishcare.Dishwasher.Option.ExtraDry`). */
  key: z.string(),
  /** Last segment of the key, for display. */
  name: z.string(),
  type: z.enum(['boolean', 'number', 'enum', 'string']),
  access: DishwasherAccessSchema,
  /** The appliance reports this entity as currently available. */
  available: z.boolean(),
  /** Unit the description declares for a number; null when it declares none. */
  unit: z.string().nullable(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  step: z.number().nullable(),
  /** Allowed members of an enum; null for other types. */
  enumValues: z.array(z.string()).nullable(),
  defaultValue: DishwasherValueSchema.nullable(),
})
export type DishwasherOptionDescriptor = z.infer<typeof DishwasherOptionDescriptorSchema>

export const DishwasherProgramSchema = z.object({
  /** Feature key (`Dishcare.Dishwasher.Program.Eco50`) — what `setProgram` / `start` take. */
  key: z.string(),
  name: z.string(),
  /** The appliance currently offers this program. */
  available: z.boolean(),
  /** The options this program lists, with the program-level access / availability / default. */
  options: z.array(DishwasherOptionDescriptorSchema),
})
export type DishwasherProgram = z.infer<typeof DishwasherProgramSchema>

export const DishwasherOptionsSchema = z.object({
  availability: DishwasherAvailabilitySchema,
  /** What the appliance can be told to do, from the commands its description declares. */
  supportsStart: z.boolean(),
  supportsPause: z.boolean(),
  supportsResume: z.boolean(),
  supportsStop: z.boolean(),
  supportsPower: z.boolean(),
  /** Every program the description lists, with its options. */
  programs: z.array(DishwasherProgramSchema),
  /** Every option and setting entity the description lists (programs reference these by key). */
  options: z.array(DishwasherOptionDescriptorSchema),
})
export type DishwasherOptions = z.infer<typeof DishwasherOptionsSchema>

export const dishwasherCapability = {
  name: 'dishwasher',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.Dishwasher],
  methods: {
    /**
     * Start a program. Without `program` the selected one starts. `options` are
     * option feature keys; each is checked against the program's constraints.
     */
    start: method(
      z.object({
        deviceId: DeviceIdSchema,
        program: z.string().min(1).optional(),
        options: z.record(z.string(), DishwasherValueSchema).optional(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'dishwasher.start',
            label: 'Start cycle',
            phrase: 'Start {device}',
            icon: 'play',
            openArgs: [
              {
                key: 'program',
                label: 'Programme',
                offer: {
                  kind: 'dynamic',
                  from: 'status',
                  field: 'availablePrograms',
                },
                optional: true,
              },
            ],
          },
        ],
      },
    ),
    /** Pause the running dishwasher program. */
    pause: method(z.object({ deviceId: DeviceIdSchema }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.pause',
          label: 'Pause',
          phrase: 'Pause {device}',
          icon: 'pause',
        },
      ],
    }),
    /** Resume a paused dishwasher program. */
    resume: method(z.object({ deviceId: DeviceIdSchema }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.resume',
          label: 'Resume',
          phrase: 'Resume {device}',
          icon: 'play',
        },
      ],
    }),
    /** Stop the running dishwasher program. */
    stop: method(z.object({ deviceId: DeviceIdSchema }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.stop',
          label: 'Stop',
          phrase: 'Stop {device}',
          icon: 'square',
        },
      ],
    }),
    /** Select (not start) a program; refused when the appliance does not offer it. */
    setProgram: method(
      z.object({
        deviceId: DeviceIdSchema,
        program: z.string().min(1),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'dishwasher.program',
            label: 'Choose programme',
            phrase: 'Select the {program} programme on {device}',
            icon: 'list',
            openArgs: [
              {
                key: 'program',
                label: 'Programme',
                offer: {
                  kind: 'dynamic',
                  from: 'status',
                  field: 'availablePrograms',
                },
              },
            ],
          },
        ],
      },
    ),
    /** Switch the dishwasher on or off. */
    setPower: method(z.object({ deviceId: DeviceIdSchema, on: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.powerOn',
          label: 'Power on',
          phrase: 'Turn on {device}',
          icon: 'power',
          args: { on: true },
        },
        {
          id: 'dishwasher.powerOff',
          label: 'Power off',
          phrase: 'Turn off {device}',
          icon: 'power-off',
          args: { on: false },
        },
      ],
    }),
    /** Turn the half-load option on or off. */
    setHalfLoad: method(z.object({ deviceId: DeviceIdSchema, on: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.halfLoadOn',
          label: 'Half load on',
          phrase: 'Turn on half load on {device}',
          icon: 'contrast',
          args: { on: true },
        },
        {
          id: 'dishwasher.halfLoadOff',
          label: 'Half load off',
          phrase: 'Turn off half load on {device}',
          icon: 'contrast',
          args: { on: false },
        },
      ],
    }),
    /** Turn the Hygiene Plus option on or off. */
    setHygienePlus: method(z.object({ deviceId: DeviceIdSchema, on: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.hygienePlusOn',
          label: 'Hygiene Plus on',
          phrase: 'Turn on Hygiene Plus on {device}',
          icon: 'sparkles',
          args: { on: true },
        },
        {
          id: 'dishwasher.hygienePlusOff',
          label: 'Hygiene Plus off',
          phrase: 'Turn off Hygiene Plus on {device}',
          icon: 'sparkles',
          args: { on: false },
        },
      ],
    }),
    /** Turn the extra-dry option on or off. */
    setExtraDry: method(z.object({ deviceId: DeviceIdSchema, on: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.extraDryOn',
          label: 'Extra dry on',
          phrase: 'Turn on extra dry on {device}',
          icon: 'sun',
          args: { on: true },
        },
        {
          id: 'dishwasher.extraDryOff',
          label: 'Extra dry off',
          phrase: 'Turn off extra dry on {device}',
          icon: 'sun',
          args: { on: false },
        },
      ],
    }),
    /** Turn the intensive-zone option on or off. */
    setIntensiveZone: method(z.object({ deviceId: DeviceIdSchema, on: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.intensiveZoneOn',
          label: 'Intensive zone on',
          phrase: 'Turn on the intensive zone on {device}',
          icon: 'flame',
          args: { on: true },
        },
        {
          id: 'dishwasher.intensiveZoneOff',
          label: 'Intensive zone off',
          phrase: 'Turn off the intensive zone on {device}',
          icon: 'flame',
          args: { on: false },
        },
      ],
    }),
    /** Turn the speed-boost (VarioSpeed Plus) option on or off. */
    setVarioSpeedPlus: method(z.object({ deviceId: DeviceIdSchema, on: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.varioSpeedOn',
          label: 'Speed boost on',
          phrase: 'Turn on the speed boost on {device}',
          icon: 'zap',
          args: { on: true },
        },
        {
          id: 'dishwasher.varioSpeedOff',
          label: 'Speed boost off',
          phrase: 'Turn off the speed boost on {device}',
          icon: 'zap',
          args: { on: false },
        },
      ],
    }),
    /** Turn the child lock on or off. */
    setChildLock: method(z.object({ deviceId: DeviceIdSchema, on: z.boolean() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'dishwasher.childLockOn',
          label: 'Child lock on',
          phrase: 'Turn on the child lock of {device}',
          icon: 'lock',
          args: { on: true },
        },
        {
          id: 'dishwasher.childLockOff',
          label: 'Child lock off',
          phrase: 'Turn off the child lock of {device}',
          icon: 'lock-open',
          args: { on: false },
        },
      ],
    }),
    /**
     * Write any option or setting by feature key. Refused when the description does
     * not list it, it is not writable or not available now, or the value is outside
     * its declared range / members.
     */
    setOption: method(
      z.object({
        deviceId: DeviceIdSchema,
        key: z.string().min(1),
        value: DishwasherValueSchema,
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        notOperatorFacing:
          'a raw appliance option key/value; every option worth naming has its own action above',
      },
    ),
    /** What this appliance can do, from its own description — the UI is derived from it. */
    getOptions: method(z.object({ deviceId: DeviceIdSchema }), DishwasherOptionsSchema, {
      auth: 'protected',
    }),
  },
  status: {
    schema: DishwasherStatusSchema,
    kind: 'poll',
  },
  runtimeState: DishwasherStatusSchema,
  durability: 'session',
  history: {
    fields: {
      filterCleaningDue: { kind: 'boolean' },
      machineCareDue: { kind: 'boolean' },
      progress: { kind: 'gauge', unit: '%', deadband: 2 },
      // The coarse and the appliance's own state: change-only enums.
      state: { kind: 'enum' },
      operationState: { kind: 'enum' },
      // Counts down every poll; one point a minute draws a cycle exactly enough.
      remaining: { kind: 'gauge', unit: 's', minIntervalMs: 60_000, rollup: 'none' },
      doorOpen: { kind: 'boolean' },
      powerOn: { kind: 'boolean' },
    },
  },
  vocabulary: {
    noun: 'Dishwasher',
    order: 2020,
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: 'Cycle',
        values: [
          { value: 'idle', label: 'Idle' },
          {
            value: 'running',
            label: 'Running',
            phrase: 'When {device} starts a cycle',
          },
          { value: 'paused', label: 'Paused' },
          {
            value: 'finished',
            label: 'Finished',
            phrase: 'When {device} finishes',
          },
          {
            value: 'error',
            label: 'Error',
            phrase: 'When {device} reports an error',
          },
          { value: 'unavailable', label: 'Unavailable' },
        ],
        icon: 'washing-machine',
      },
      {
        kind: 'numeric',
        field: 'progress',
        quantity: 'the cycle progress',
        label: 'Progress',
        unit: '%',
        icon: 'loader',
      },
      {
        kind: 'boolean',
        field: 'doorOpen',
        label: 'Door open',
        whenTrue: 'When the door of {device} opens',
        whenFalse: 'When the door of {device} closes',
        icon: 'door-open',
      },
      {
        kind: 'boolean',
        field: 'filterCleaningDue',
        label: 'Filter cleaning due',
        whenTrue: 'When {device} asks for its filter to be cleaned',
        whenFalse: 'When the filter reminder of {device} clears',
        icon: 'funnel',
      },
      {
        kind: 'boolean',
        field: 'machineCareDue',
        label: 'Machine care due',
        whenTrue: 'When {device} asks for a machine-care cycle',
        whenFalse: 'When the machine-care reminder of {device} clears',
        icon: 'wrench',
      },
    ],
  },
} as const satisfies CapabilityDefinition

export type IDishwasherProvider = InferProvider<typeof dishwasherCapability>
