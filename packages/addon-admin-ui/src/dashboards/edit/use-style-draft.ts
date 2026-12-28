/** The style of a widget while it is being chosen, and the size it brings. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { useState } from 'react'
import type { GridSize } from '../model/layout'
import { refitSize } from '../model/size-scale'
import { type DrawnStyle, drawnStyleOf, fittingStyle, stylesOf } from '../model/style-sizes'
import { styleSubjectOf } from '../widgets/style/style-subject'
import type { ScaleOfTile } from '../widgets/style/use-widget-scale'
import type { StyleChoice } from './StyleField'

export interface StyleDraftOptions {
  readonly widget: DashboardWidget
  /** The device chosen for it; `null` while it is not read. */
  readonly deviceId: number | undefined
  readonly tile: DeviceTile | null
  readonly size: GridSize
  readonly columns: number
  readonly scaleOf: ScaleOfTile
}

export interface StyleDraft {
  /** `null` while they are not known. */
  readonly choices: readonly StyleChoice[] | null
  readonly value: StyleChoice
  readonly choose: (choice: StyleChoice) => void
  /** What is stored; `null` leaves the look as it is, with whatever this version does not know. */
  readonly style: DrawnStyle | null
  /** The size on the page being edited. */
  readonly size: GridSize
  /** The sizes to refit it to on every page size; absent when nothing about them changed. */
  readonly sizes?: readonly GridSize[]
  /** The style or the device changed, and its sizes are not known yet: nothing can be stored. */
  readonly waiting: boolean
}

export function useStyleDraft(options: StyleDraftOptions): StyleDraft {
  const { widget, deviceId, tile, size, columns, scaleOf } = options
  const stored = drawnStyleOf(widget)
  const [picked, setPicked] = useState<DrawnStyle | null>(stored)
  const subject = tile && styleSubjectOf(tile)
  const style = picked !== null && subject ? fittingStyle(subject, picked) : picked
  const changed = picked !== stored || (picked !== null && deviceId !== widget.devices[0])
  const sizes = changed && tile && style !== null ? scaleOf(tile, style)?.sizes : undefined
  return {
    choices: subject && [...(stored === null ? ['now' as const] : []), ...stylesOf(subject)],
    value: style ?? 'now',
    choose: (choice) => setPicked(choice === 'now' ? null : choice),
    style: changed ? style : null,
    size: sizes ? refitSize(sizes, size, columns) : size,
    ...(sizes && { sizes }),
    waiting: changed && style !== null && sizes === undefined,
  }
}
