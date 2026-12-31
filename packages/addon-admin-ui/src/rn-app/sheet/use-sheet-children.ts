/**
 * Which of the page's devices have children, and which child the open sheet shows. The children are
 * read with the page from the start, so opening a sheet asks for nothing new.
 */
import type { DeviceTile } from '@dominevo/types'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PageTiles } from '../../dashboards/data/page-tiles'
import { useContainers } from '../../dashboards/data/rooms'
import { PERSON } from '../native-host'
import { childrenOf } from './children'

export interface ChildTile {
  readonly deviceId: number
  readonly tile: DeviceTile
}

/** Every child a sheet of these devices could list. */
export function useChildIds(deviceIds: readonly number[]): readonly number[] {
  const containers = useContainers(PERSON)
  return useMemo(
    () => deviceIds.flatMap((id) => childrenOf(containers, id)),
    [containers, deviceIds],
  )
}

export interface SheetChildren {
  /** Those of the open device that are there for this person, as the hub has them. */
  readonly listed: readonly ChildTile[]
  /** The one the sheet shows in place of the device; `null` = the device itself. */
  readonly shown: ChildTile | null
  readonly enter: (deviceId: number) => void
  readonly back: () => void
}

/** `left` runs when the shown child goes away by itself: what was asked about it is dropped. */
export function useSheetChildren(
  sheet: number | null,
  tiles: PageTiles,
  left: () => void,
): SheetChildren {
  const containers = useContainers(PERSON)
  const listed =
    sheet === null
      ? []
      : childrenOf(containers, sheet).flatMap((deviceId): ChildTile[] => {
          const read = tiles.tileOf(deviceId)
          return read.status === 'ok' ? [{ deviceId, tile: read.tile }] : []
        })
  const [picked, setPicked] = useState<{ readonly of: number; readonly id: number } | null>(null)
  const shown =
    picked && picked.of === sheet
      ? (listed.find((one) => one.deviceId === picked.id) ?? null)
      : null
  const gone = picked !== null && picked.of === sheet && shown === null
  useEffect(() => {
    if (picked && picked.of !== sheet) setPicked(null)
    if (!gone) return
    setPicked(null)
    left()
  }, [picked, sheet, gone, left])
  const enter = useCallback(
    (id: number) => {
      if (sheet !== null) setPicked({ of: sheet, id })
    },
    [sheet],
  )
  const back = useCallback(() => {
    setPicked(null)
    left()
  }, [left])
  return { listed, shown, enter, back }
}
