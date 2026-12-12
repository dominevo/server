import type { ConsumableItem } from '@dominevo/types'

import type { PickOption } from './notification-rule-pickers'

/**
 * The consumable-key picker's options from the consumables of the devices in
 * scope (planning#1135).
 *
 * One entry per KEY: the first label seen wins (two devices of one integration
 * name the same item the same way). Sorted by label so the list does not
 * reorder between polls.
 */
export function mergeConsumableKeys(
  statuses: readonly (readonly ConsumableItem[] | undefined)[],
): readonly PickOption[] {
  const byKey = new Map<string, PickOption>()
  for (const items of statuses) {
    for (const item of items ?? []) {
      if (!byKey.has(item.key))
        byKey.set(item.key, {
          value: item.key,
          label: item.label,
          hint: item.key,
        })
    }
  }
  return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label))
}
