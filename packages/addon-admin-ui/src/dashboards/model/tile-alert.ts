/** What asks to be seen though its device does not say so. Pure. */
import type { DeviceTile } from '@dominevo/types'

/** A door or a window left open asks to be seen, as a lock left unlocked does. */
export function alerted(tile: DeviceTile): DeviceTile {
  const open = tile.role === 'contact' && tile.state === 'open' && tile.tone !== 'danger'
  return open ? { ...tile, tone: 'warning' } : tile
}
