/** What the bar of the chosen tile offers, by the tile. */
import type { DashboardWidget } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import { TILE_SHEETS, tileActions } from '../edit/tile-sheets'

const offered = (widgetId: string): readonly string[] => {
  const widget: DashboardWidget = { id: 'w1', source: 'core', widgetId, config: {}, devices: [] }
  return tileActions({
    widget,
    sheets: TILE_SHEETS,
    text: (key) => key,
    onSheet: () => undefined,
    onRemove: () => undefined,
  }).map(({ id }) => id)
}

describe('the bar of the chosen tile', () => {
  it('offers a name for a tile that draws it, and none for the tile of the system', () => {
    expect(offered('attention')).toContain('name')
    expect(offered('system')).not.toContain('name')
    expect(offered('system')).toEqual(expect.arrayContaining(['settings', 'when', 'remove']))
  })
})
