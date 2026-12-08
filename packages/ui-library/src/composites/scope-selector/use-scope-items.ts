/**
 * The items a scope list draws, from the picker items the call sites already
 * hold. A DEVICE list is grouped by area (read here, once the read answers) and
 * typed by its device type; any other list (nodes, classes, zones, faces)
 * names its own group through `groupOf` and keeps its `type` as the Type filter.
 *
 * Nothing is added or dropped: an item the caller did not hand over is never
 * listed (D1138), and an area read that has not answered groups nothing under
 * "No area" (D315).
 */
import { useMemo } from 'react'
import { useUiText } from '../../contexts/ui-text'
import type { AddManyItem } from '../add-many-dialog/add-many-model'
import { typeLabel } from '../device-picker/device-filter-bar'
import {
  pickerNeedsDeviceAreas,
  usePickerAreas,
  usePickerDeviceAreas,
  withResolvedAreas,
} from '../device-picker/device-picker-grouping'
import type { PickerId, PickerItem } from '../device-picker/device-picker-model'

export interface ScopeItemsOptions<Id extends PickerId> {
  /** A device list: grouped by area, typed by device type. */
  readonly devices?: boolean
  /** A non-device list's group title for an item. */
  readonly groupOf?: (item: PickerItem<Id>) => string | undefined
  /** A non-device list's Type filter value for an item. */
  readonly typeOf?: (item: PickerItem<Id>) => string | undefined
}

export function useScopeItems<Id extends PickerId>(
  items: readonly PickerItem<Id>[],
  { devices = false, groupOf, typeOf }: ScopeItemsOptions<Id> = {},
): readonly AddManyItem<Id>[] {
  const t = useUiText()
  const areas = usePickerAreas(devices)
  const deviceAreas = usePickerDeviceAreas(devices && pickerNeedsDeviceAreas(items))
  return useMemo(() => {
    const resolved = devices ? withResolvedAreas(items, deviceAreas) : items
    return resolved.map((item): AddManyItem<Id> => {
      const area =
        devices && areas.state === 'answered' && item.areaId != null
          ? areas.path(item.areaId).at(-1)?.name
          : undefined
      const group = devices ? area : groupOf?.(item)
      const type = devices
        ? item.type === undefined
          ? undefined
          : typeLabel(item.type, t)
        : typeOf?.(item)
      return {
        id: item.id,
        name: item.name,
        ...(item.detail !== undefined ? { detail: item.detail } : {}),
        ...(group !== undefined ? { group } : {}),
        ...(item.location != null && item.location !== '' ? { location: item.location } : {}),
        ...(type !== undefined ? { type } : {}),
      }
    })
  }, [items, devices, areas, deviceAreas, groupOf, typeOf, t])
}
