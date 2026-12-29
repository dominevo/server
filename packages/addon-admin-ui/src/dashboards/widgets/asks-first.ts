/** Which commands of a dashboard ask before they run, beyond the ones the hub asks for. Pure. */
import type { DeviceTile } from '@dominevo/types'
import { styleSubjectOf } from './style/style-subject'
import type { TileAsk } from './use-tile-commands'

/** By its kind too: a panel or a lock whose state is not known offers less than it is. */
export const isGuarded = (tile: DeviceTile): boolean => {
  const subject = styleSubjectOf(tile)
  return [subject, tile.kind].some((one) => one === 'lock' || one === 'alarm')
}

/**
 * A lock and an alarm never act on a single press, wherever on a dashboard they are pressed:
 * `useCommands` passes everything through here. The tile has a question only for what lets
 * somebody in, and its words are a closed list that installed phones read: arming, and locking, are
 * asked here in the words of the command. One that needs a code still opens the device.
 */
export const askingFirst = (tile: DeviceTile, asked: TileAsk): TileAsk =>
  isGuarded(tile) && !asked.confirm ? { ...asked, confirm: 'action' } : asked
