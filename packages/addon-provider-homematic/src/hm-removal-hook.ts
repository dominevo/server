import { leavesTarget, returnSelectedSettings } from '@dominevo/types'
import type {
  DeviceDataEntry,
  DeviceRemovedResult,
  DeviceRepointedReference,
  DeviceRepointInput,
  DeviceRepointResult,
  IDeviceRemovalHookProvider,
  IScopedLogger,
} from '@dominevo/types'

/** The part of a persisted device row a re-point needs. */
export interface HmDeviceRow {
  readonly id: number
  readonly parentDeviceId: number | null
}

export interface HmRemovalHookDeps {
  readonly addonId: string
  readonly logger: IScopedLogger
  /** The owner's durable device rows. REJECTS when the read fails (unknown is not "none"). */
  readonly listRows: () => Promise<readonly HmDeviceRow[]>
  /** The addon's per-device store (`<addonId>:addon-devices`). */
  readonly readStore: (deviceId: number) => Promise<Record<string, unknown>>
  readonly writeStore: (deviceId: number, patch: Record<string, unknown>) => Promise<void>
}

/**
 * The `device-removal-hook` of the Homematic provider. It keeps no per-device DATA of its own,
 * so removal is a no-op; what it owns is the carry-over of an actuator child's per-device
 * settings onto its container when the container folds into its only actuator (planning#1445): those are
 * cleared with the removed child (D865), so the fold moves them first.
 */
export function createHmRemovalHook(deps: HmRemovalHookDeps): IDeviceRemovalHookProvider {
  const reference = (
    key: string,
    outcome: DeviceRepointedReference['outcome'],
    detail: string,
  ): DeviceRepointedReference => ({
    kind: 'device-link',
    owner: deps.addonId,
    refId: key,
    label: `Setting ${key}`,
    outcome,
    detail,
  })

  return {
    onDeviceRemoved: async (): Promise<DeviceRemovedResult> => ({ counts: {} }),
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> => [],
    repointDeviceReferences: async (input: DeviceRepointInput): Promise<DeviceRepointResult> => {
      // The way back (planning#1462): the parent hands the listed settings to the child created again.
      if (input.only !== undefined) return returnSelectedSettings(deps, input)
      const { fromDeviceId: from, toDeviceId: to, dryRun } = input
      const rows = await deps.listRows()
      const child = rows.find((r) => r.id === from)
      const parent = rows.find((r) => r.id === to)
      // Only an actuator child of its own container: any other pair holds nothing of ours.
      if (child === undefined || parent === undefined || child.parentDeviceId !== to) {
        return { read: 'ok', error: null, references: [] }
      }
      const source = await deps.readStore(from)
      const target = await deps.readStore(to)
      const leaves = leavesTarget(input)
      const references: DeviceRepointedReference[] = []
      const carry: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(source)) {
        if (key in target && !leaves({ owner: deps.addonId, kind: 'device-link', refId: key })) {
          references.push(reference(key, 'merged', 'the device already had a value; it was kept'))
          continue
        }
        carry[key] = value
        references.push(
          reference(key, dryRun ? 'would-repoint' : 'repointed', 'copied onto the folded device'),
        )
      }
      if (!dryRun && Object.keys(carry).length > 0) {
        await deps.writeStore(to, carry)
        deps.logger.info('Homematic fold: per-device settings carried onto the folded device', {
          tags: { deviceId: from },
          meta: { to, keys: Object.keys(carry) },
        })
      }
      return { read: 'ok', error: null, references }
    },
  }
}
