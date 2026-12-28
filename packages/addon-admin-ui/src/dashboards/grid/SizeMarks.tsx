/** The sizes a widget may have, each at the place its corner would go to while that corner is held. */
import type { SectionPos } from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridSize } from '../model/layout'
import { sameSize } from '../model/size-scale'
import { type SectionBoxes, type Span, toCss, widgetBox } from './geometry'
import {
  type Corner,
  findWidget,
  type Grab,
  isNorth,
  isWest,
  roomFrom,
  sizedFrom,
  type SizesOf,
} from './gestures'

export interface SizeMark {
  readonly size: GridSize
  readonly left: Span
  readonly top: number
}

const plus = (a: Span, b: Span): Span => ({ share: a.share + b.share, px: a.px + b.px })

/** Where the held corner of the widget would be at each size there is room for. */
export function sizeMarks(
  sections: readonly SectionPos[],
  boxes: SectionBoxes,
  sizes: readonly GridSize[],
  held: { readonly id: string; readonly corner: Corner },
): readonly SizeMark[] {
  const placed = findWidget(sections, held.id)
  const box = placed && boxes.get(placed.section.id)
  if (!placed || !box) return []
  const room = roomFrom(placed, held.corner)
  return sizes
    .filter(({ w, h }) => w <= room.w && h <= room.h)
    .map((size) => {
      const rect = sizedFrom(placed.item, held.corner, size)
      const { left, width, top, height } = widgetBox(box, rect, placed.section.w)
      return {
        size,
        left: isWest(held.corner) ? left : plus(left, width),
        top: isNorth(held.corner) ? top : top + height,
      }
    })
}

/** The sizes of the widget whose corner is held, or none: it is another thing, or free to be any size. */
export const heldSizes = (
  held: Grab | undefined,
  sizesOf: SizesOf | undefined,
): readonly GridSize[] | undefined =>
  held?.target === 'widget' && held.corner ? sizesOf?.(held.id) : undefined

export interface SizeMarksProps {
  readonly marks: readonly SizeMark[]
  /** The size the widget takes if it is let go now. */
  readonly current: GridSize
}

export function SizeMarks({ marks, current }: SizeMarksProps): ReactNode {
  const { t } = useTranslation()
  return (
    <ul aria-label={t('dashboards.grid.sizes')} className="pointer-events-none">
      {marks.map(({ size, left, top }) => {
        const isCurrent = sameSize(size, current)
        return (
          <li
            key={`${size.w}x${size.h}`}
            aria-label={t('dashboards.grid.size', { w: size.w, h: size.h })}
            aria-current={isCurrent}
            className={cn(
              'absolute z-40 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-primary font-semibold tabular-nums ring-3 ring-background',
              isCurrent
                ? 'z-50 bg-primary px-2.5 py-1 text-sm text-primary-foreground'
                : 'bg-background px-2 py-0.5 text-xs text-foreground',
            )}
            // ui-check-ok: computed geometry
            style={{ left: toCss(left), top }}
          >
            {t('dashboards.grid.cells', { w: size.w, h: size.h })}
          </li>
        )
      })}
    </ul>
  )
}
