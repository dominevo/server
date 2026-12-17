/**
 * The `device-removal-hook` every exporter that keeps an exposure list shares (planning#1204):
 * a deleted device leaves every instance that exposed it, `describeDeviceUse` names those
 * instances, and a re-point moves the exposure onto the other device. What differs per
 * platform — how an instance lists, unexposes and (re)exposes a device — is supplied.
 *
 * The exported id on the outside platform is derived from the device id, so a moved exposure
 * is a NEW endpoint there: every re-point carries that in its `detail`.
 */

import { carryExposedName, type ExposedNameStore } from './export-name.js'
import type {
  DeviceDataEntry,
  DeviceReference,
  DeviceRemovedInput,
  DeviceRemovedResult,
  DeviceRepointedReference,
  DeviceRepointInput,
  DeviceRepointResult,
  DeviceUseResult,
  IDeviceRemovalHookProvider,
} from '../capabilities/device-removal-hook.cap.js'
import type { IScopedLogger } from '../interfaces/logging.js'

/** One instance (skill, home, target…) exposing one device. */
export interface ExportExposure {
  readonly instanceId: string
  readonly instanceName: string
  readonly deviceId: number
}

export interface ExportRemovalDeps {
  /** The addon that owns the exposure (its addon id). */
  readonly owner: string
  /** What an instance is called in a label, e.g. `Alexa skill`. */
  readonly instanceNoun: string
  readonly logger: IScopedLogger
  /** Every device every instance exposes. Throws when it cannot be read. */
  readonly exposures: () => Promise<readonly ExportExposure[]>
  /** Take the device out of one instance (idempotent). */
  readonly unexpose: (instanceId: string, deviceId: number) => Promise<void>
  /**
   * Expose `to` in the instance and take `from` out. `merged` when `to` was already exposed,
   * so `from` only left.
   */
  /** The per-device store the instances' exposed names live in; a moved exposure keeps its name. */
  readonly names?: ExposedNameStore
  readonly move: (
    instanceId: string,
    from: number,
    to: number,
  ) => Promise<{ readonly merged: boolean }>
}

export type ExportRemovalHook = IDeviceRemovalHookProvider &
  Required<Pick<IDeviceRemovalHookProvider, 'repointDeviceReferences'>>

const IDENTITY_CHANGES =
  'the exported endpoint id is derived from the device id, so the outside platform sees a new device'

export function createExportRemovalHook(deps: ExportRemovalDeps): ExportRemovalHook {
  const labelOf = (e: ExportExposure): string => `${deps.instanceNoun} ${e.instanceName}`
  /** Carry the instance's exposed name; a sentence for the detail when it could not be. */
  const carryName = async (instanceId: string, from: number, to: number): Promise<string | null> => {
    if (deps.names === undefined) return null
    try {
      return (await carryExposedName(deps.names, instanceId, from, to))
        ? 'the exposed name moved with it'
        : null
    } catch (err: unknown) {
      deps.logger.warn('export: exposed name NOT carried to the target', {
        tags: { deviceId: from },
        meta: { instanceId, to, error: String(err) },
      })
      return `the exposed name could not be carried: ${err instanceof Error ? err.message : String(err)}`
    }
  }
  const failure = (err: unknown): { read: 'failed'; error: string; references: [] } => ({
    read: 'failed',
    error: err instanceof Error ? err.message : String(err),
    references: [],
  })
  return {
    onDeviceRemoved: async (input: DeviceRemovedInput): Promise<DeviceRemovedResult> => {
      let exposures = 0
      for (const e of await deps.exposures()) {
        if (e.deviceId !== input.deviceId) continue
        await deps.unexpose(e.instanceId, e.deviceId)
        exposures += 1
        deps.logger.info('export: deleted device unexposed', {
          tags: { deviceId: input.deviceId },
          meta: { instanceId: e.instanceId },
        })
      }
      return { counts: { exposures } }
    },
    describeDeviceUse: async ({ deviceId }): Promise<DeviceUseResult> => {
      try {
        const references: DeviceReference[] = (await deps.exposures())
          .filter((e) => e.deviceId === deviceId)
          .map((e) => ({
            kind: 'export' as const,
            owner: deps.owner,
            refId: `${e.instanceId}:${deviceId}`,
            label: labelOf(e),
            effect: 'deleted-with-device' as const,
          }))
        return { read: 'ok', error: null, references }
      } catch (err: unknown) {
        return failure(err)
      }
    },
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> =>
      (await deps.exposures()).map((e) => ({ store: 'exposure', deviceId: e.deviceId, count: 1 })),
    repointDeviceReferences: async (input: DeviceRepointInput): Promise<DeviceRepointResult> => {
      const { fromDeviceId: from, toDeviceId: to, dryRun } = input
      let held: readonly ExportExposure[]
      try {
        held = (await deps.exposures()).filter((e) => e.deviceId === from)
      } catch (err: unknown) {
        return failure(err)
      }
      const references: DeviceRepointedReference[] = []
      for (const e of held) {
        const base = {
          kind: 'export' as const,
          owner: deps.owner,
          refId: `${e.instanceId}:${from}`,
          label: labelOf(e),
        }
        if (dryRun) {
          references.push({ ...base, outcome: 'would-repoint', detail: IDENTITY_CHANGES })
          continue
        }
        try {
          const done = await deps.move(e.instanceId, from, to)
          const carried = await carryName(e.instanceId, from, to)
          deps.logger.info('export: exposure re-pointed', {
            tags: { deviceId: from },
            meta: { instanceId: e.instanceId, to, merged: done.merged },
          })
          references.push({
            ...base,
            outcome: done.merged ? 'merged' : 'repointed',
            detail: carried === null ? IDENTITY_CHANGES : `${IDENTITY_CHANGES}; ${carried}`,
          })
        } catch (err: unknown) {
          deps.logger.warn('export: exposure NOT re-pointed', {
            tags: { deviceId: from },
            meta: { instanceId: e.instanceId, to, error: String(err) },
          })
          references.push({
            ...base,
            outcome: 'cannot-repoint',
            detail: err instanceof Error ? err.message : String(err),
          })
        }
      }
      return { read: 'ok', error: null, references }
    },
  }
}
