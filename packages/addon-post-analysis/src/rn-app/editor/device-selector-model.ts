/**
 * device-selector-model — the pure half of `SelectorDevicePickerSheet`: the picker's items as the
 * kit selector's groups, and the selector's answer (option values, text) back as ids. Ids are
 * numbers or strings; they travel as text and return through the lookup built with the groups.
 */
import type { KitSelectorGroup } from '@dominevo/viewer-kit'

import {
  groupPickerDevices,
  type PickerGroup,
  type PickerId,
  type PickerItem,
} from '../form/device-picker-model.js'

export interface SelectorGroups<Id extends PickerId> {
  readonly groups: readonly KitSelectorGroup[]
  /** Option value → the id it stands for. */
  readonly byValue: ReadonlyMap<string, Id>
}

/** One selector group per (type, room) group, named by `titleOf`. */
export function selectorGroupsOf<Id extends PickerId>(
  devices: readonly PickerItem<Id>[],
  titleOf: (group: PickerGroup<Id>) => string,
): SelectorGroups<Id> {
  const byValue = new Map<string, Id>()
  const groups = groupPickerDevices(devices, []).map(
    (group): KitSelectorGroup => ({
      id: group.key,
      title: titleOf(group),
      options: group.devices.map((device) => {
        byValue.set(String(device.id), device.id)
        return {
          value: String(device.id),
          label: device.name,
          ...(device.detail !== undefined ? { detail: device.detail } : {}),
        }
      }),
    }),
  )
  return { groups, byValue }
}

/**
 * The value after a tick: what the selector now holds, plus every selected id the list does not
 * draw (a removed device stays selected until the operator removes it, D49).
 */
export function idsAfterSelection<Id extends PickerId>(
  current: readonly Id[],
  next: readonly string[],
  byValue: ReadonlyMap<string, Id>,
): Id[] {
  const kept = current.filter((id) => !byValue.has(String(id)))
  const picked = next.flatMap((text) => {
    const id = byValue.get(text)
    return id === undefined ? [] : [id]
  })
  return [...kept, ...picked]
}
