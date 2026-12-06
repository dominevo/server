import { z } from 'zod'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import { DeviceType } from '../device/device-type.js'
/**
 * Firmware/software update entity. Installed on a `DeviceType.Update` device.
 * Surfaces current vs available version, whether an update is available, the
 * update state, and an install action. Read-mostly and POLL-driven: backends
 * such as the Homematic CCU do not broadcast firmware-descriptor changes, so
 * the client re-queries `getStatus` (which reads the live descriptor) rather
 * than relying on push delivery. `installUpdate` triggers the install
 * (best-effort — providers throw if the backend rejects it).
 */
export const UpdateStatusSchema = z.object({
  currentVersion: z.string().nullable(),
  availableVersion: z.string().nullable(),
  /**
   * DEVICE-CAPABILITY flag: the entity supports firmware updates at all — NOT
   * a per-state "an update is available right now" flag; that is `updateAvailable`.
   */
  updatable: z.boolean(),
  /**
   * An update is available right now: `hasFirmwareUpdate(status)` — both
   * versions known, neither `0.0.0` (no firmware file), and the two differ.
   * Every provider sets it through that predicate. The UI surfaces adopt it in
   * planning#252 Task 3; until then some still compare versions themselves.
   * Defaults to `false` so a provider not yet redeployed (no field) reads as "no update", never as a parse failure.
   */
  updateAvailable: z.boolean().default(false),
  state: z.string().nullable(), // e.g. 'UP_TO_DATE' / 'DELIVER_FIRMWARE_IMAGE' (provider-verbatim)
  inProgress: z.boolean(),
})
export type UpdateStatus = z.infer<typeof UpdateStatusSchema>

/** The version a backend reports for "no firmware file available". */
const NO_FIRMWARE_VERSION = '0.0.0'

/**
 * The ONE answer to "is an update available": both versions are known, neither
 * is the `0.0.0` placeholder, and the two differ. Providers set
 * `UpdateStatus.updateAvailable` through it, so no consumer compares versions.
 */
export function hasFirmwareUpdate(
  status: Pick<UpdateStatus, 'currentVersion' | 'availableVersion'>,
): boolean {
  const { currentVersion, availableVersion } = status
  if (currentVersion === null || availableVersion === null) return false
  if (currentVersion === NO_FIRMWARE_VERSION || availableVersion === NO_FIRMWARE_VERSION) {
    return false
  }
  return currentVersion !== availableVersion
}

export const updateCapability = {
  name: 'update',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.Update],
  methods: {
    /** Install the available update. */
    installUpdate: method(z.void(), z.void(), {
      kind: 'mutation',
      auth: 'admin',
      actions: [
        {
          id: 'update.install',
          label: 'Install update',
          phrase: 'Install the available update on {device}',
          icon: 'download',
        },
      ],
    }),
  },
  status: { schema: UpdateStatusSchema, kind: 'poll' },
  runtimeState: UpdateStatusSchema,

  /**
   * Runtime-state durability: **session** — a restored `inProgress: true` describes an update that is no longer running; versions are re-probed at boot.
   *
   * See `RuntimeStateDurability`. Enforced by
   * `scripts/check-runtime-state-durability.ts`.
   */
  durability: 'session',
  /**
   * History (D850): none — text and state.
   */
  history: 'none',
  vocabulary: {
    noun: 'Firmware update',
    order: 2170,
    state: [
      {
        kind: 'boolean',
        field: 'updateAvailable',
        label: 'Update available',
        whenTrue: 'When an update is available for {device}',
        whenFalse: 'When {device} is up to date',
        icon: 'download',
      },
      {
        kind: 'boolean',
        field: 'updatable',
        label: 'Supports firmware updates',
        whenTrue: 'When {device} supports firmware updates',
        whenFalse: 'When {device} does not support firmware updates',
        icon: 'download',
      },
      {
        kind: 'boolean',
        field: 'inProgress',
        label: 'Updating',
        whenTrue: 'When {device} starts updating',
        whenFalse: 'When {device} finishes updating',
        icon: 'loader',
      },
    ],
  },
} as const satisfies CapabilityDefinition

export type IUpdateProvider = InferProvider<typeof updateCapability>
