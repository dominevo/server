/**
 * The admin side of the device picker's "Group by" (Area | Location | None):
 * the remembered choice, and the area read. What each mode DRAWS is
 * `device-picker-model.ts` (shared with the viewer); this only supplies what
 * is side-specific.
 *
 *  - The choice lives in `localStorage`, one value for every device picker in
 *    this browser. Storage that throws or holds an unknown value (a retired
 *    `zone` included) is the default (`area`), never an error.
 *  - The areas are read whenever the picker's panel is open (the Area filter
 *    needs them even in Location or None mode) — the caller mounts this with
 *    the panel — and a failure stays a FAILURE: an empty list would put every
 *    device under "No area", a claim of absence from a read that did not
 *    answer (D315). The model then groups by location and the panel says why.
 *  - The tree walks (`areaIncludes`, `areaPath`) are `@dominevo/types`'; they
 *    ride in the answered read so the model stays free of imports.
 */
import { areaIncludes, areaPath } from '@dominevo/types'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useSystem } from '../../contexts/system-context.js'
import { readPickableDevices } from './pickable-devices.js'
import {
  PICKER_DEFAULT_GROUP_BY,
  type PickerAreasRead,
  type PickerGroupBy,
  type PickerId,
  type PickerItem,
  parsePickerGroupBy,
} from './device-picker-model'

export const DEVICE_PICKER_GROUP_STORAGE_KEY = 'dominevo.admin.device-picker.group-by'

/**
 * Under `listAreas`'s own prefix, so the Areas page's invalidation of
 * `[['deviceManager', 'listAreas']]` refreshes it too.
 */
const PICKER_AREAS_QUERY_KEY = [['deviceManager', 'listAreas'], 'device-picker'] as const
const PICKER_AREAS_STALE_MS = 60_000

/** The stored choice; the default when storage is absent, throws or is unreadable. */
export function readStoredGroupBy(): PickerGroupBy {
  try {
    const raw = globalThis.localStorage?.getItem(DEVICE_PICKER_GROUP_STORAGE_KEY) ?? null
    return raw === null ? PICKER_DEFAULT_GROUP_BY : parsePickerGroupBy(raw)
  } catch {
    return PICKER_DEFAULT_GROUP_BY
  }
}

/** Remember the choice; a storage that refuses keeps it for this page only. */
export function writeStoredGroupBy(next: PickerGroupBy): void {
  try {
    globalThis.localStorage?.setItem(DEVICE_PICKER_GROUP_STORAGE_KEY, next)
  } catch {
    // Storage unavailable (private window, quota): the choice holds until reload.
  }
}

/** The group-by choice, seeded from and written to `localStorage`. */
export interface StoredGroupBy {
  readonly groupBy: PickerGroupBy
  readonly setGroupBy: (next: PickerGroupBy) => void
}

export function useStoredGroupBy(): StoredGroupBy {
  const [groupBy, setState] = useState<PickerGroupBy>(readStoredGroupBy)
  const setGroupBy = (next: PickerGroupBy): void => {
    setState(next)
    writeStoredGroupBy(next)
  }
  return { groupBy, setGroupBy }
}

/** The areas, with whether the read ANSWERED — read only while `enabled`. */
export function usePickerAreas(enabled: boolean): PickerAreasRead {
  const trpcClient = useSystem().trpcClient
  const { data, isError } = useQuery({
    queryKey: PICKER_AREAS_QUERY_KEY,
    enabled,
    staleTime: PICKER_AREAS_STALE_MS,
    queryFn: () => trpcClient.deviceManager.listAreas.query(),
  })
  // One object per ANSWER, not per render: the panel regroups whenever this
  // changes, and a fresh object each keystroke would regroup on every one.
  return useMemo((): PickerAreasRead => {
    if (data !== undefined) {
      return {
        state: 'answered',
        areas: data,
        includes: (areaId) => areaIncludes(data, areaId),
        path: (areaId) => areaPath(data, areaId),
      }
    }
    return isError ? { state: 'failed' } : { state: 'pending' }
  }, [data, isError])
}

/** The area of each device by id, with whether the read ANSWERED (D315). */
export type PickerDeviceAreasRead =
  | { readonly state: 'answered'; readonly byDevice: ReadonlyMap<number, string | null> }
  | { readonly state: 'pending' | 'failed' }

const PICKER_DEVICE_AREAS_QUERY_KEY = ['ui-library', 'device-picker-device-areas'] as const

/**
 * One fleet read answering "which area is this device in" for every caller
 * that lists devices without carrying `areaId` itself — read only while
 * `enabled` (some listed device has no `areaId` of its own).
 */
export function usePickerDeviceAreas(enabled: boolean): PickerDeviceAreasRead {
  const trpcClient = useSystem().trpcClient
  const { data, isError } = useQuery({
    queryKey: PICKER_DEVICE_AREAS_QUERY_KEY,
    enabled,
    staleTime: PICKER_AREAS_STALE_MS,
    queryFn: async (): Promise<ReadonlyMap<number, string | null>> => {
      const fleet = await readPickableDevices(trpcClient)
      return new Map(fleet.map((device) => [device.deviceId, device.areaId ?? null]))
    },
  })
  return useMemo((): PickerDeviceAreasRead => {
    if (data !== undefined) return { state: 'answered', byDevice: data }
    return isError ? { state: 'failed' } : { state: 'pending' }
  }, [data, isError])
}

/** True when some listed item has no `areaId` of its own (absent, not null). */
export function pickerNeedsDeviceAreas<Id extends PickerId>(
  items: readonly PickerItem<Id>[],
): boolean {
  return items.some((item) => typeof item.id === 'number' && item.areaId === undefined)
}

/**
 * Fill each item's missing `areaId` from the fleet read; a caller-provided
 * `areaId` (null included) wins. Until the read answers the items are
 * returned untouched — the caller says "pending", never "No area".
 */
export function withResolvedAreas<Id extends PickerId>(
  items: readonly PickerItem<Id>[],
  read: PickerDeviceAreasRead,
): readonly PickerItem<Id>[] {
  if (read.state !== 'answered') return items
  return items.map((item) =>
    item.areaId !== undefined || typeof item.id !== 'number'
      ? item
      : { ...item, areaId: read.byDevice.get(item.id) ?? null },
  )
}
