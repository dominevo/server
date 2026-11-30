import { z } from 'zod'
import {
  method,
  type CapabilityDefinition,
  type InferProvider,
  optionalMethod,
} from './capability-definition.js'
import { DeviceType, DeviceRole } from '../device/device-type.js'
import { readingMeta } from '../units/quantity.js'
/**
 * Window covering / blinds / garage door / valve cap. Models HA
 * `cover.*` entities — anything that moves between an open and a
 * closed state with optional intermediate positioning and tilt.
 *
 * State follows HA's canonical lifecycle: `open` / `opening` /
 * `closing` / `closed` / `stopped`. `position` (0 closed, 100 open)
 * and `tiltPosition` are nullable — some shutters only support
 * full open/close, some Venetian blinds add tilt but no slat
 * positioning, garage doors are usually positionless. Providers
 * populate only what the hardware reports.
 *
 * The cap intentionally does NOT split tilt into a sibling cap:
 * physical hardware that has tilt always has the main position
 * surface too, so the coupling stays inside one slice + one method
 * group rather than spreading across two registrations.
 *
 * Sub-surface gating paired with `DeviceFeature` flags:
 *   - `CoverPositionable` — intermediate `position` slider
 *   - `CoverTilt` — slat-tilt slider
 *   - `CoverStoppable` — the `stop` control (a no-op `stop` never declares it)
 */

export const CoverStateSchema = z.enum(['open', 'opening', 'closing', 'closed', 'stopped'])
export type CoverState = z.infer<typeof CoverStateSchema>

export const CoverStatusSchema = z.object({
  /** Lifecycle state of the cover. */
  state: CoverStateSchema,
  /** 0 = fully closed, 100 = fully open. Null when the device has
   *  no intermediate position surface. */
  position: z.number().min(0).max(100).nullable().meta(readingMeta('percentage')),
  /** 0 = closed slats, 100 = open slats. Null when no tilt support. */
  tiltPosition: z.number().min(0).max(100).nullable().meta(readingMeta('percentage')),
  /** Ms epoch when the slice was last updated. */
  lastChangedAt: z.number(),
})

export type CoverStatus = z.infer<typeof CoverStatusSchema>

export const coverCapability = {
  name: 'cover',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.Cover],
  methods: {
    /** Open the cover fully. */
    open: method(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'cover.open',
          label: 'Open',
          phrase: 'Open {device}',
          icon: 'arrow-up-to-line',
          effect: { field: 'state', value: 'open' },
        },
      ],
    }),
    /** Close the cover fully. */
    close: method(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'cover.close',
          label: 'Close',
          phrase: 'Close {device}',
          icon: 'arrow-down-to-line',
          effect: { field: 'state', value: 'closed' },
        },
      ],
    }),
    /** Stop the cover where it is. */
    stop: optionalMethod(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'cover.stop',
          label: 'Stop',
          phrase: 'Stop {device}',
          icon: 'square',
        },
      ],
    }),
    /** Move the cover to a position from 0 to 100. */
    setPosition: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        position: z.number().min(0).max(100),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'cover.position',
            label: 'Set position',
            phrase: 'Move {device} to {position} open',
            icon: 'blinds',
            effect: { field: 'position', fromArg: 'position' },
            openArgs: [
              {
                key: 'position',
                label: 'Position',
                offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
              },
            ],
          },
        ],
      },
    ),
    /** Set the cover's tilt from 0 to 100. */
    setTiltPosition: optionalMethod(
      z.object({
        deviceId: z.number().int().nonnegative(),
        tiltPosition: z.number().min(0).max(100),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'cover.tilt',
            label: 'Set tilt',
            phrase: 'Tilt {device} to {tiltPosition}',
            icon: 'blinds',
            effect: { field: 'tiltPosition', fromArg: 'tiltPosition' },
            openArgs: [
              {
                key: 'tiltPosition',
                label: 'Tilt',
                offer: { kind: 'number', min: 0, max: 100, step: 1, unit: '%' },
              },
            ],
          },
        ],
      },
    ),
  },
  status: {
    schema: CoverStatusSchema,
    kind: 'push',
  },
  /**
   * Runtime-state slice — mirrored by the kernel. UI controls watch
   * the slice for live position changes during a move.
   */
  runtimeState: CoverStatusSchema,

  /**
   * Runtime-state durability: **restored** — position survives a restart on the device; the mirror should agree at boot rather than read blank.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'restored',
  /**
   * History (D850): recorded series. Actuator tier: position keeps every tick of a movement.
   */
  history: {
    fields: {
      position: { kind: 'gauge', unit: '%', minIntervalMs: 0 },
    },
  },
  /** Clock fields: written, but excluded from the compare that decides
   *  whether persisting is worth a SQLite commit. */
  volatileStateFields: ['lastChangedAt'],
  vocabulary: {
    noun: 'Cover',
    order: 1030,
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: 'State',
        values: [
          {
            value: 'open',
            label: 'Open',
            phrase: 'When {device} is fully open',
          },
          {
            value: 'opening',
            label: 'Opening',
            phrase: 'When {device} starts opening',
          },
          {
            value: 'closing',
            label: 'Closing',
            phrase: 'When {device} starts closing',
          },
          {
            value: 'closed',
            label: 'Closed',
            phrase: 'When {device} is fully closed',
          },
          {
            value: 'stopped',
            label: 'Stopped',
            phrase: 'When {device} stops part-way',
          },
        ],
        icon: 'blinds',
      },
      {
        kind: 'numeric',
        field: 'position',
        quantity: 'the opening',
        label: 'Position',
        unit: '%',
        icon: 'blinds',
      },
    ],
    overrides: {
      byRole: {
        [DeviceRole.CoverGarage]: {
          actions: {
            'cover.open': {
              phrase: 'Open the garage door {device}',
              icon: 'warehouse',
            },
            'cover.close': {
              phrase: 'Close the garage door {device}',
              icon: 'warehouse',
            },
          },
        },
        [DeviceRole.CoverGate]: {
          actions: {
            'cover.open': {
              phrase: 'Open the gate {device}',
              icon: 'fence',
            },
            'cover.close': {
              phrase: 'Close the gate {device}',
              icon: 'fence',
            },
          },
        },
        [DeviceRole.CoverDoor]: {
          actions: {
            'cover.open': {
              phrase: 'Open the door {device}',
              icon: 'door-open',
            },
            'cover.close': {
              phrase: 'Close the door {device}',
              icon: 'door-closed',
            },
          },
        },
        [DeviceRole.CoverWindow]: {
          actions: {
            'cover.open': {
              phrase: 'Open the window {device}',
              icon: 'app-window',
            },
            'cover.close': {
              phrase: 'Close the window {device}',
              icon: 'app-window',
            },
          },
        },
        [DeviceRole.CoverShutter]: {
          actions: {
            'cover.open': {
              phrase: 'Raise the shutter {device}',
            },
            'cover.close': {
              phrase: 'Lower the shutter {device}',
            },
          },
        },
        [DeviceRole.CoverAwning]: {
          actions: {
            'cover.open': {
              phrase: 'Extend the awning {device}',
            },
            'cover.close': {
              phrase: 'Retract the awning {device}',
            },
          },
        },
      },
    },
  },
} as const satisfies CapabilityDefinition

export type ICoverProvider = InferProvider<typeof coverCapability>
