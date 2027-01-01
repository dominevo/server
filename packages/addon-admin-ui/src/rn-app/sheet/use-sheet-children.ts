/**
 * Which of the page's devices have children, and which child the open sheet shows. The children are
 * read with the page from the start, so opening a sheet asks for nothing new. The devices of a group
 * are named by its detail, so they are read with the page while its sheet is open.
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

const NO_IDS: readonly number[] = []

/** The devices of the group whose sheet is open, as its detail named them. */
export interface SheetMembers {
  readonly of: number
  readonly ids: readonly number[]
}

/** The devices the open sheet's group has, the group itself aside; none for any other sheet. */
export function membersOf(sheet: number | null, members: SheetMembers | null): readonly number[] {
  if (sheet === null || members?.of !== sheet) return NO_IDS
  return members.ids
}

/** The same devices in the same order are the same list: nothing is read again for them. */
export function sameMembers(a: SheetMembers | null, b: SheetMembers | null): boolean {
  if (a === null || b === null) return a === b
  return a.of === b.of && a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i])
}

export interface Unlisted {
  readonly pending: number
  readonly failed: number
}

export interface SheetChildren {
  /** What the listed ones are to the open device: the children of a container, or a group's devices. */
  readonly kind: 'children' | 'members'
  /** Those of the open device that are there for this person, as the hub has them. */
  readonly listed: readonly ChildTile[]
  /** Of the same, those whose tile is not there to be listed: still being read, or not read. */
  readonly unlisted: Unlisted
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
  members: readonly number[] = NO_IDS,
): SheetChildren {
  const containers = useContainers(PERSON)
  const children = sheet === null ? NO_IDS : childrenOf(containers, sheet)
  const kind = children.length > 0 ? 'children' : 'members'
  const ids = kind === 'children' ? children : [...new Set(members)].filter((id) => id !== sheet)
  // One the hub says is not there is left out, and nothing is said of it. One that is not read is
  // counted: it may be a lock, and must not look absent.
  const reads = ids.map((deviceId) => ({ deviceId, read: tiles.tileOf(deviceId) }))
  const listed = reads.flatMap(({ deviceId, read }): ChildTile[] =>
    read.status === 'ok' ? [{ deviceId, tile: read.tile }] : [],
  )
  const countOf = (status: 'pending' | 'failed'): number =>
    reads.filter(({ read }) => read.status === status).length
  const unlisted = { pending: countOf('pending'), failed: countOf('failed') }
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
  return { kind, listed, unlisted, shown, enter, back }
}
