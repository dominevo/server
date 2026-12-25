/** What the hub works out of a draft: the same call, and so the same answer, as on the page. */
import type { ResolvedWidget } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { useMemo } from 'react'
import {
  type AutoRead,
  type AutoWidgets,
  autoItemsOf,
  useAutoWidgetsRead,
} from '../data/auto-widgets'
import { type PageTiles, usePageTiles } from '../data/page-tiles'
import type { Config } from './auto-draft'

export interface AutoPreview {
  readonly auto: AutoWidgets
  readonly tiles: PageTiles
  readonly read: AutoRead
  readonly answer: ResolvedWidget | null
}

/** Asks nothing for a widget the hub does not work out. */
export function useAutoPreview(
  callerId: string,
  widget: DashboardWidget,
  config: Config,
): AutoPreview {
  const items = useMemo(() => autoItemsOf([{ ...widget, config }]), [widget, config])
  const auto = useAutoWidgetsRead(callerId, items)
  const tiles = usePageTiles(callerId, auto.deviceIds)
  const read = auto.readOf(widget.id)
  return { auto, tiles, read, answer: read.status === 'ok' ? read.answer : null }
}
