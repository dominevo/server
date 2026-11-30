import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'
/**
 * Alarm-panel cap. Models HA `alarm_control_panel.*` on
 * `DeviceType.AlarmPanel`. State follows HA's canonical lifecycle
 * across disarmed / armed_(home|away|night|vacation|custom_bypass) /
 * arming / pending / triggered / disarming.
 *
 * Many panels require a PIN code on arm / disarm — the optional
 * `code` field on the methods passes it through to the upstream
 * service; it's NEVER persisted in the runtime slice or any event
 * payload. Whether a code is required is the slice's `codeRequired`
 * (#459): `null` when the provider cannot tell (D393).
 *
 * `availableModes` mirrors HA's `supported_features`-derived arm
 * mode list — the UI renders only the buttons the panel accepts.
 */

export const AlarmStateSchema = z.enum([
  'disarmed',
  'armed_home',
  'armed_away',
  'armed_night',
  'armed_vacation',
  'armed_custom_bypass',
  'arming',
  'disarming',
  'pending',
  'triggered',
])
export type AlarmState = z.infer<typeof AlarmStateSchema>

export const AlarmArmModeSchema = z.enum(['home', 'away', 'night', 'vacation', 'custom_bypass'])
export type AlarmArmMode = z.infer<typeof AlarmArmModeSchema>

export const AlarmPanelStatusSchema = z.object({
  /** Current lifecycle state. */
  state: AlarmStateSchema,
  /**
   * The arm mode the machine belongs to under transitional words
   * (`arming` / `pending` / `triggered` / `disarming`). `null` when
   * disarmed or when a provider cannot name one. Exporters MUST prefer
   * this over an in-process memo — a HomeKit accessory that missed the
   * settled `armed_*` slice used to map `pending` to DISARMED and hide
   * an entry delay.
   */
  // `.optional()` so a restored pre-field slice still parses; exporters treat
  // absent the same as `null` (no remembered mode).
  targetMode: AlarmArmModeSchema.nullable().optional(),
  /** Subset of arm modes the panel accepts. UI renders one button per
   *  mode in this list. */
  availableModes: z.array(AlarmArmModeSchema),
  /**
   * Whether the panel requires a PIN on arm / disarm (#459; the field was
   * `requiresCode`, and the `alarm-pin-required` device feature is gone).
   * `null` = the provider cannot tell (D393), never `false`. A slice restored
   * from before the rename is upgraded at boot by `restoredFieldRenames`.
   */
  codeRequired: z.boolean().nullable(),
  /** Ms epoch when the slice was last updated. */
  lastChangedAt: z.number(),
})

export type AlarmPanelStatus = z.infer<typeof AlarmPanelStatusSchema>

export const alarmPanelCapability = {
  name: 'alarm-panel',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.AlarmPanel],
  methods: {
    /**
     * Force the panel into the `triggered` state — used by HA
     * automations to surface external sensor events through the panel
     * (e.g. a Reolink camera intrusion event firing the security
     * system). Provider rejects when the panel hardware doesn't
     * support a software-initiated trigger.
     */
    trigger: method(z.object({ deviceId: z.number().int().nonnegative() }), z.void(), {
      kind: 'mutation',
      auth: 'protected',
      actions: [
        {
          id: 'alarm.trigger',
          label: 'Trigger alarm',
          phrase: 'Trigger the alarm on {device}',
          icon: 'siren',
        },
      ],
    }),
    /** Disarm the alarm panel, with a PIN code when it needs one. */
    disarm: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        code: z.string().min(1).optional(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'alarm.disarm',
            label: 'Disarm',
            phrase: 'Disarm {device}',
            icon: 'shield-off',
            effect: { field: 'state', value: 'disarmed' },
            hold: {
              effects: [
                {
                  field: 'state',
                  value: 'disarming',
                  when: { field: 'state', notIn: ['disarmed'] },
                },
              ],
            },
            openArgs: [
              {
                key: 'code',
                label: 'PIN code',
                offer: { kind: 'text', secret: true },
                optional: true,
              },
            ],
          },
        ],
      },
    ),
    /** Arm the alarm panel in the given mode, with a PIN code when it needs one. */
    arm: method(
      z.object({
        deviceId: z.number().int().nonnegative(),
        mode: AlarmArmModeSchema,
        /** Optional PIN code. Required when `codeRequired === true`.
         *  Passed through to the upstream service; never persisted. */
        code: z.string().min(1).optional(),
      }),
      z.void(),
      {
        kind: 'mutation',
        auth: 'protected',
        actions: [
          {
            id: 'alarm.arm.home',
            label: 'Arm home',
            phrase: 'Arm {device} for home',
            icon: 'house',
            effect: { field: 'state', value: 'armed_home' },
            hold: {
              effects: [
                {
                  field: 'state',
                  value: 'arming',
                  when: { field: 'state', notIn: ['armed_home'] },
                },
              ],
            },
            args: { mode: 'home' },
            openArgs: [
              {
                key: 'code',
                label: 'PIN code',
                offer: { kind: 'text', secret: true },
                optional: true,
              },
            ],
          },
          {
            id: 'alarm.arm.away',
            label: 'Arm away',
            phrase: 'Arm {device} for away',
            icon: 'shield-check',
            effect: { field: 'state', value: 'armed_away' },
            hold: {
              effects: [
                {
                  field: 'state',
                  value: 'arming',
                  when: { field: 'state', notIn: ['armed_away'] },
                },
              ],
            },
            args: { mode: 'away' },
            openArgs: [
              {
                key: 'code',
                label: 'PIN code',
                offer: { kind: 'text', secret: true },
                optional: true,
              },
            ],
          },
          {
            id: 'alarm.arm.night',
            label: 'Arm night',
            phrase: 'Arm {device} for the night',
            icon: 'moon',
            effect: { field: 'state', value: 'armed_night' },
            hold: {
              effects: [
                {
                  field: 'state',
                  value: 'arming',
                  when: { field: 'state', notIn: ['armed_night'] },
                },
              ],
            },
            args: { mode: 'night' },
            openArgs: [
              {
                key: 'code',
                label: 'PIN code',
                offer: { kind: 'text', secret: true },
                optional: true,
              },
            ],
          },
          {
            id: 'alarm.arm.vacation',
            label: 'Arm vacation',
            phrase: 'Arm {device} for vacation',
            icon: 'plane',
            effect: { field: 'state', value: 'armed_vacation' },
            hold: {
              effects: [
                {
                  field: 'state',
                  value: 'arming',
                  when: { field: 'state', notIn: ['armed_vacation'] },
                },
              ],
            },
            args: { mode: 'vacation' },
            openArgs: [
              {
                key: 'code',
                label: 'PIN code',
                offer: { kind: 'text', secret: true },
                optional: true,
              },
            ],
          },
          {
            id: 'alarm.arm.custom_bypass',
            label: 'Arm custom bypass',
            phrase: 'Arm {device} with its custom bypass',
            icon: 'shield-half',
            effect: { field: 'state', value: 'armed_custom_bypass' },
            hold: {
              effects: [
                {
                  field: 'state',
                  value: 'arming',
                  when: { field: 'state', notIn: ['armed_custom_bypass'] },
                },
              ],
            },
            args: { mode: 'custom_bypass' },
            openArgs: [
              {
                key: 'code',
                label: 'PIN code',
                offer: { kind: 'text', secret: true },
                optional: true,
              },
            ],
          },
        ],
      },
    ),
  },
  status: {
    schema: AlarmPanelStatusSchema,
    kind: 'push',
  },
  /**
   * Runtime-state slice — mirrored by the kernel. UI panel reads the
   * full slice; renders an arm button per `availableModes` entry and
   * a PIN field iff `codeRequired === true`.
   */
  runtimeState: AlarmPanelStatusSchema,

  /**
   * Runtime-state durability: **restored** — armed state is the one thing a panel must not lose across a restart.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'restored',
  /**
   * A slice persisted before #459 carries `requiresCode`; the boot seed reads it
   * once into `codeRequired` (`restoredPart`), so no reader meets the old key,
   * and rewrites the row once without it (`seedMirrorFromRow`) — so this entry
   * can be dropped after every node has booted once on a release that has it.
   */
  restoredFieldRenames: { requiresCode: 'codeRequired' },
  /**
   * History (D850): the panel's lifecycle state as an `enum` series —
   * change-only, no floor, so an `arming -> pending -> triggered` sequence of a
   * few seconds keeps every step. Who armed it stays in the events ledger.
   */
  history: { fields: { state: { kind: 'enum' } } },
  /** Clock fields: written, but excluded from the compare that decides
   *  whether persisting is worth a SQLite commit. */
  volatileStateFields: ['lastChangedAt'],
  vocabulary: {
    noun: 'Alarm panel',
    order: 1120,
    state: [
      {
        kind: 'enum',
        field: 'state',
        label: 'Alarm state',
        values: [
          {
            value: 'disarmed',
            label: 'Disarmed',
            phrase: 'When {device} is disarmed',
          },
          {
            value: 'armed_home',
            label: 'Armed home',
            phrase: 'When {device} is armed for home',
          },
          {
            value: 'armed_away',
            label: 'Armed away',
            phrase: 'When {device} is armed for away',
          },
          {
            value: 'armed_night',
            label: 'Armed night',
            phrase: 'When {device} is armed for the night',
          },
          {
            value: 'armed_vacation',
            label: 'Armed vacation',
          },
          {
            value: 'armed_custom_bypass',
            label: 'Armed with bypass',
          },
          { value: 'arming', label: 'Arming' },
          { value: 'disarming', label: 'Disarming' },
          { value: 'pending', label: 'Entry delay' },
          {
            value: 'triggered',
            label: 'Triggered',
            phrase: 'When {device} goes off',
          },
        ],
        icon: 'shield',
      },
    ],
  },
} as const satisfies CapabilityDefinition

export type IAlarmPanelProvider = InferProvider<typeof alarmPanelCapability>
