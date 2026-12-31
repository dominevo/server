/** A tile whose words write their measures the person's way, where they are read as they are. */
import type { DeviceTile } from '@dominevo/types'
import { localNumbers } from '../../dashboards/model/tenths'

/** The hub writes a point: what a room or the sentence quotes of it is rewritten here. */
export const localTile = (tile: DeviceTile, language: string): DeviceTile => ({
  ...tile,
  stateText: { ...tile.stateText, text: localNumbers(tile.stateText.text, language) },
  value: tile.value && { ...tile.value, text: localNumbers(tile.value.text, language) },
})
