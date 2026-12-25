/**
 * use-read-on-view — binds `inbox-read-on-view` to the History list: the list's own events in, one `mark` per batch
 * out. The rules live in the model; this hook only hands it what React and the list know.
 */

import { useKitFrameActive } from '@dominevo/viewer-kit'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  type FlatListProps,
  type LayoutChangeEvent,
  type NativeSyntheticEvent,
  Platform,
  type ScrollEventData,
} from 'react-native'
import { createReadOnView, type ReadOnView } from './inbox-read-on-view.js'
import type { InboxEntry } from './inbox-schemas.js'

/** Half of a row for a quarter of a second: a row that only flew past was not shown. */
const VIEWABILITY = { itemVisiblePercentThreshold: 50, minimumViewTime: 250 } as const

export interface ReadOnViewInput<TRow> {
  readonly entries: readonly InboxEntry[]
  /** The entry ids a list row shows (none for a day header). */
  readonly idsOf: (row: TRow) => readonly string[]
  readonly send: (entries: readonly InboxEntry[]) => Promise<boolean>
  /** Identifies the question the list answers: a change ends this list and starts another. */
  readonly listKey: string
  /** An older page exists: a list that fits now may still grow. */
  readonly canGrow: boolean
  readonly selecting: boolean
  readonly covered: boolean
}

export type ReadOnViewListProps<TRow> = Pick<
  FlatListProps<TRow>,
  | 'onViewableItemsChanged'
  | 'viewabilityConfig'
  | 'onScrollBeginDrag'
  | 'onScroll'
  | 'scrollEventThrottle'
  | 'onLayout'
  | 'onContentSizeChange'
>

export function useReadOnView<TRow>(input: ReadOnViewInput<TRow>): {
  readonly listProps: ReadOnViewListProps<TRow>
  readonly keepUnread: ReadOnView['keepUnread']
  readonly flush: ReadOnView['flush']
} {
  const latest = useRef(input)
  latest.current = input
  const [model] = useState(() =>
    createReadOnView({
      entries: () => latest.current.entries,
      send: (entries) => latest.current.send(entries),
      positionsOnly: Platform.OS === 'web',
    }),
  )
  const active = useKitFrameActive()
  const { listKey, selecting, covered, canGrow } = input

  useEffect(() => {
    model.surroundings({ active, selecting, covered })
  }, [model, active, selecting, covered])
  useEffect(() => () => model.leave(), [model, listKey])

  const heights = useRef({ view: 0, content: 0 })
  const tellFits = useRef((): void => undefined)
  tellFits.current = (): void => {
    const { view, content } = heights.current
    model.fits(view > 0 && content > 0 && content <= view && !latest.current.canGrow)
  }
  useEffect(() => tellFits.current(), [canGrow, listKey])

  // The list refuses a viewability callback that changes: these are made once.
  const listProps = useMemo<ReadOnViewListProps<TRow>>(
    () => ({
      viewabilityConfig: VIEWABILITY,
      onViewableItemsChanged: ({ viewableItems }) =>
        model.visible(viewableItems.flatMap((v) => latest.current.idsOf(v.item))),
      onScrollBeginDrag: () => model.dragged(),
      onScroll: (e: NativeSyntheticEvent<ScrollEventData>) =>
        model.scrolledTo(e.nativeEvent.contentOffset.y),
      scrollEventThrottle: 100,
      onLayout: (e: LayoutChangeEvent) => {
        heights.current = { ...heights.current, view: e.nativeEvent.layout.height }
        tellFits.current()
      },
      onContentSizeChange: (_width: number, content: number) => {
        heights.current = { ...heights.current, content }
        tellFits.current()
      },
    }),
    [model],
  )
  return { listProps, keepUnread: model.keepUnread, flush: model.flush }
}
