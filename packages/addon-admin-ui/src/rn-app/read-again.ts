/** What is read about a device is read again each time its tile is another one. */
import type { DeviceTile } from '@dominevo/types'
import { useEffect, useRef } from 'react'

export function useReadAgain(tile: DeviceTile, connected: boolean, refetch: () => unknown): void {
  const shown = useRef(tile)
  useEffect(() => {
    if (shown.current === tile) return
    shown.current = tile
    if (connected) void refetch()
  }, [tile, connected, refetch])
}
