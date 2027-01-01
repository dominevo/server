/**
 * "On 84 W" under the name of a tile of one cell: the state quietly, then the number. Drawn only where
 * the two fit the line, so that no number is ever cut; where they do not, what was drawn before.
 */
import type { DeviceTile } from '@dominevo/types'
import { type DashboardWidget, secondDeviceOf } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageTilesContext } from '../data/page-tiles'
import type { GridSize } from '../model/layout'
import { secondReadingOf, type TileReadingWords } from '../model/second-reading'
import { rewritten } from '../model/tenths'

/** The second value of a widget at this size, in the language of the page; `null` for none. */
export function useSecondReading(
  widget: DashboardWidget,
  tile: DeviceTile,
  size: GridSize,
): TileReadingWords | null {
  const { tileOf, stale } = usePageTilesContext()
  const { i18n } = useTranslation()
  // Only where a second device was chosen: a tile of one cell without one is drawn as it always was.
  if (size.w !== 1 || size.h !== 1 || secondDeviceOf(widget) === undefined) return null
  const found = secondReadingOf(widget, tile, { tileOf, stale })
  return (
    found && {
      state: rewritten(found.state, i18n.language),
      value: rewritten(found.value, i18n.language),
    }
  )
}

export interface ReadingLineProps {
  readonly name: string
  readonly reading: TileReadingWords
  /** Stands in where the two do not fit. */
  readonly children: ReactNode
}

export function ReadingLine({ name, reading, children }: ReadingLineProps): ReactNode {
  const line = useRef<HTMLParagraphElement>(null)
  const [fits, setFits] = useState(true)
  useLayoutEffect(() => {
    const element = line.current
    if (!element) return
    const measure = (): void => setFits(element.scrollWidth <= element.clientWidth + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watched = new ResizeObserver(measure)
    watched.observe(element)
    return () => watched.disconnect()
  }, [])
  return (
    <>
      {fits && (
        <p className="max-w-full truncate text-center text-label font-semibold leading-3.75 text-foreground">
          {name}
        </p>
      )}
      <p
        ref={line}
        data-testid={fits ? 'reading-line' : undefined}
        aria-hidden={!fits}
        className={cn(
          'w-full overflow-hidden whitespace-nowrap text-center text-caption leading-3.5 text-foreground-muted',
          !fits && 'invisible h-0',
        )}
      >
        {reading.state !== '' && `${reading.state} `}
        <span className="font-semibold tabular-nums text-foreground">{reading.value}</span>
      </p>
      {!fits && children}
    </>
  )
}
