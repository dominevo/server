/**
 * The items a scope list draws, from the picker items the call sites already
 * hold. A DEVICE list (`useDeviceScopeItems`) is grouped by area (read here,
 * once the read answers) and typed by its device type; any other list (nodes,
 * classes, zones, faces: `useScopeItems`) names its own group through
 * `groupOf`, reads nothing and needs no hub client.
 *
 * Nothing is added or dropped: an item the caller did not hand over is never
 * listed (D1138), and an area read that has not answered groups nothing under
 * "No area" (D315).
 */
import { useMemo } from 'react'
import { useUiText } from '../../contexts/ui-text'
import type { AddManyItem } from '../add-many-dialog/add-many-model'
import { typeLabel } from '../device-picker/device-filter-bar'
import { useDeviceProviderLabels } from '../device-picker/device-provider-label'
import {
  pickerNeedsDeviceAreas,
  usePickerAreas,
  usePickerDeviceAreas,
  withResolvedAreas,
} from '../device-picker/device-picker-grouping'
import type { PickerId, PickerItem } from '../device-picker/device-picker-model'

export interface ScopeItemsOptions<Id extends PickerId> {
  /** A non-device list's group title for an item. */
  readonly groupOf?: (item: PickerItem<Id>) => string | undefined
  /** A non-device list's Type filter value for an item. */
  readonly typeOf?: (item: PickerItem<Id>) => string | undefined
}

function toAddManyItem<Id extends PickerId>(
  item: PickerItem<Id>,
  group: string | undefined,
  type: string | undefined,
): AddManyItem<Id> {
  return {
    id: item.id,
    name: item.name,
    ...(item.detail !== undefined ? { detail: item.detail } : {}),
    ...(group !== undefined ? { group } : {}),
    ...(item.location != null && item.location !== '' ? { location: item.location } : {}),
    ...(type !== undefined ? { type } : {}),
  }
}

export function useScopeItems<Id extends PickerId>(
  items: readonly PickerItem<Id>[],
  { groupOf, typeOf }: ScopeItemsOptions<Id> = {},
): readonly AddManyItem<Id>[] {
  return useMemo(
    () => items.map((item) => toAddManyItem(item, groupOf?.(item), typeOf?.(item))),
    [items, groupOf, typeOf],
  )
}

/** A device list: grouped by area once the area read answers, typed by device type. */
export function useDeviceScopeItems(
  items: readonly PickerItem<number>[],
): readonly AddManyItem<number>[] {
  const t = useUiText()
  const areas = usePickerAreas(true)
  const deviceAreas = usePickerDeviceAreas(pickerNeedsDeviceAreas(items))
  const providers = useDeviceProviderLabels(true)
  return useMemo(() => {
    const resolved = withResolvedAreas(items, deviceAreas)
    return resolved.map((item) => {
      const chain =
        areas.state === 'answered' && item.areaId != null
          ? areas.path(item.areaId).map((a) => a.name)
          : []
      const area = chain.at(-1)
      const type = item.type === undefined ? undefined : typeLabel(item.type, t)
      // The second line tells same-named devices apart: room, type, container, provider.
      const second = [
        item.location != null && item.location !== '' ? item.location : undefined,
        type,
        item.detail,
        providers.get(item.id),
      ].filter((part): part is string => part !== undefined)
      const base = {
        ...toAddManyItem(item, area, type),
        ...(chain.length > 1 ? { groupPath: chain } : {}),
      }
      return second.length > 0 ? { ...base, detail: second.join(' · ') } : base
    })
  }, [items, areas, deviceAreas, providers, t])
}
