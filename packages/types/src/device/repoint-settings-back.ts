/**
 * The settings half of a selective re-point (planning#1462): a provider that copied a child's
 * per-device settings onto the parent it folded into gives them back when the device returns to a
 * container. The value handed back is the one the parent holds NOW, so what the operator changed
 * while the device was folded is not lost.
 *
 * Written to the child first and dropped from the parent after, so a run killed in between is run
 * again and ends in the same place.
 */
import type {
  DeviceRepointedReference,
  DeviceRepointInput,
  DeviceRepointResult,
} from '../capabilities/device-removal-hook.cap.js'
import type { IScopedLogger } from '../interfaces/logging.js'
import { repointSelector, selectionEcho } from './repoint-selection.js'

/** The part of a persisted device row the hand-back needs. */
export interface SettingsBackRow {
  readonly id: number
  readonly parentDeviceId: number | null
}

export interface SettingsBackDeps {
  readonly addonId: string
  readonly logger: IScopedLogger
  /** The owner's durable device rows. REJECTS when the read fails (unknown is not "none"). */
  readonly listRows: () => Promise<readonly SettingsBackRow[]>
  readonly readStore: (deviceId: number) => Promise<Record<string, unknown>>
  /** A field whose value is `undefined` is removed. */
  readonly writeStore: (deviceId: number, patch: Record<string, unknown>) => Promise<void>
}

/** `input` carries `only`: `fromDeviceId` is the parent, `toDeviceId` the child created again. */
export async function returnSelectedSettings(
  deps: SettingsBackDeps,
  input: DeviceRepointInput,
): Promise<DeviceRepointResult> {
  const { fromDeviceId: from, toDeviceId: to, dryRun } = input
  const selects = repointSelector(input)
  const referenceTo = (
    refId: string,
  ): Pick<DeviceRepointedReference, 'kind' | 'owner' | 'refId'> => ({
    kind: 'device-link',
    owner: deps.addonId,
    refId,
  })
  const held = Object.entries(await deps.readStore(from)).filter(([key]) =>
    selects(referenceTo(key)),
  )
  const references = held.map(
    ([key]): DeviceRepointedReference => ({
      ...referenceTo(key),
      label: `Setting ${key}`,
      outcome: dryRun ? 'would-repoint' : 'repointed',
      detail: 'handed back to the device it came from',
    }),
  )
  if (dryRun || held.length === 0) {
    return { read: 'ok', error: null, references, ...selectionEcho(input) }
  }
  const child = (await deps.listRows()).find((row) => row.id === to)
  if (child === undefined || child.parentDeviceId !== from) {
    // The settings stay where they are and the caller asks again: written to an unknown device they would be lost.
    return {
      read: 'failed',
      error: `device ${to} is not registered under device ${from} yet`,
      references: [],
      ...selectionEcho(input),
    }
  }
  const already = await deps.readStore(to)
  const back = Object.fromEntries(held.filter(([key]) => !(key in already)))
  if (Object.keys(back).length > 0) await deps.writeStore(to, back)
  await deps.writeStore(from, Object.fromEntries(held.map(([key]) => [key, undefined])))
  deps.logger.info('per-device settings handed back to the child', {
    tags: { deviceId: from },
    meta: { to, keys: held.map(([key]) => key) },
  })
  return { read: 'ok', error: null, references, ...selectionEcho(input) }
}
