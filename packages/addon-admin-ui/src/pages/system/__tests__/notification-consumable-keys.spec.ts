/** The consumable-key filters of a system-event rule (planning#1135), authored on the admin. */
import type { ConsumableItem } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { mergeConsumableKeys } from '../consumable-key-options'
import {
  patchSystemEventFilters,
  systemEventFilterVisibilityFor,
} from '../notification-system-events'

function item(key: string, label: string): ConsumableItem {
  return { key, label, level: null, status: 'ok', lastResetAt: null, resettable: false }
}

describe('consumable key filters', () => {
  it('shows both lists on a device rule with a consumable kind, and on nothing else', () => {
    const shown = systemEventFilterVisibilityFor('device-events', ['device-consumable-low'])
    expect(shown.consumableKeys).toBe(true)
    expect(shown.excludeConsumableKeys).toBe(true)
    const hidden = systemEventFilterVisibilityFor('device-events', ['device-offline'])
    expect(hidden.consumableKeys).toBe(false)
    expect(hidden.excludeConsumableKeys).toBe(false)
  })

  it('writes both lists, and an emptied list is ABSENT', () => {
    const base = { kinds: ['device-consumable-low' as const] }
    const set = patchSystemEventFilters(base, {
      consumableKeys: ['foodTank'],
      excludeConsumableKeys: ['sensor'],
    })
    expect(set).toEqual({
      ...base,
      consumableKeys: ['foodTank'],
      excludeConsumableKeys: ['sensor'],
    })
    expect(patchSystemEventFilters(set, { consumableKeys: [] })).toEqual({
      ...base,
      excludeConsumableKeys: ['sensor'],
    })
  })

  it('offers one option per key, the first label winning, sorted by label', () => {
    const options = mergeConsumableKeys([
      [item('water', 'Water'), item('filter', 'Filter')],
      [item('water', 'Other name')],
      undefined,
    ])
    expect(options.map((o) => o.value)).toEqual(['filter', 'water'])
    expect(options[1]?.label).toBe('Water')
  })
})
