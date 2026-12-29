/** The style of a widget while it is being chosen, and the size it brings. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { useState } from 'react'
import { useHistoryOffer } from '../data/use-history-offer'
import type { GridSize } from '../model/layout'
import { refitSize } from '../model/size-scale'
import {
  canBeCard,
  type DrawnStyle,
  drawnStyleOf,
  fittingStyle,
  chartsHistory,
  offeredStyles,
  ownSubjectOf,
  type StyleSubject,
  stylesOf,
} from '../model/style-sizes'
import { chosenSubjectOf, widgetInStyle } from '../widgets/style/style-subject'
import type { ScaleOfTile } from '../widgets/style/use-widget-scale'
import type { StyleChoice } from './StyleField'

export interface StyleDraftOptions {
  /** Who is asking: what is read belongs to them. */
  readonly callerId: string
  /** The hub gives what is on the card of a device to administrators only. */
  readonly isAdmin: boolean
  readonly widget: DashboardWidget
  /** Absent for a widget of no device. */
  readonly deviceId: number | undefined
  /** Of the device chosen for it; `null` while it is not read. */
  readonly tile: DeviceTile | null
  readonly size: GridSize
  readonly columns: number
  readonly scaleOf: ScaleOfTile
}

export interface StyleDraft {
  /** `null` while they are not known. */
  readonly choices: readonly StyleChoice[] | null
  readonly value: StyleChoice
  /** What it is of, with the device chosen for it; `null` while that is not known. */
  readonly subject: StyleSubject | null
  readonly choose: (choice: StyleChoice) => void
  /** What is stored; `null` leaves the look as it is, with whatever this version does not know. */
  readonly style: DrawnStyle | null
  /** The widget it is in that style: a camera is another one with its picture. */
  readonly widgetId: string
  /** The size on the page being edited. */
  readonly size: GridSize
  /** The sizes to refit it to on every page size; absent when nothing about them changed. */
  readonly sizes?: readonly GridSize[]
  /** The style or the device changed, and its sizes are not known yet: nothing can be stored. */
  readonly waiting: boolean
}

export function useStyleDraft(options: StyleDraftOptions): StyleDraft {
  const { callerId, isAdmin, widget, deviceId, tile, size, columns, scaleOf } = options
  const stored = drawnStyleOf(widget)
  const [picked, setPicked] = useState<DrawnStyle | null>(stored)
  const subject = tile
    ? chosenSubjectOf(widget, tile)
    : deviceId === undefined
      ? ownSubjectOf(widget)
      : null
  const style = picked !== null && subject ? fittingStyle(subject, picked) : picked
  const changed = picked !== stored || (picked !== null && deviceId !== widget.devices[0])
  const drawn = changed && subject && style !== null ? widgetInStyle(widget, tile, style) : null
  const sizes = drawn && style !== null ? scaleOf(drawn, tile, style)?.sizes : undefined
  const readsHistory = useHistoryOffer(
    callerId,
    subject && chartsHistory(subject) ? deviceId : undefined,
  )
  const offered =
    subject && offeredStyles(subject, { readsHistory, readsCard: isAdmin && canBeCard(widget) })
  return {
    // The one it has stays among them, also for who would not be offered it.
    choices: subject && [
      ...(stored === null ? ['now' as const] : []),
      ...stylesOf(subject).filter((one) => one === style || offered?.includes(one)),
    ],
    value: style ?? 'now',
    subject,
    choose: (choice) => setPicked(choice === 'now' ? null : choice),
    style: changed ? style : null,
    widgetId: drawn?.widgetId ?? widget.widgetId,
    size: sizes ? refitSize(sizes, size, columns) : size,
    ...(sizes && { sizes }),
    waiting: changed && style !== null && sizes === undefined,
  }
}
