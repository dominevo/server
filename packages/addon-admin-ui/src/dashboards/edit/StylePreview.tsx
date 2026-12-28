/**
 * A widget as it will be on the page: drawn for real from what the hub says of its device, beside the
 * free cells of a section. A picture: nothing in it can be pressed.
 */
import type { DashboardWidget } from '@dominevo/types/client'
import { Skeleton } from '@dominevo/ui-library'
import type { CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { GAP_PX, ROW_PX } from '../grid/geometry'
import type { GridSize } from '../model/layout'
import { PictureOnly } from '../widgets/TileLink'
import { useElementSize } from '../widgets/use-element-size'
import { WidgetCell } from '../widgets/WidgetCell'

/** The columns of a phone: the free cells beside a widget are drawn up to here. */
const COLUMNS = 4
const ROWS = 3

/** The smallest cell of a phone in use, for a page that cannot be measured. */
const USUAL_CELL_PX = 80

const spanPx = (cells: number, cell: number): number => cells * cell + (cells - 1) * GAP_PX

export interface PreviewGeometry {
  readonly columns: number
  /** The width of a cell before it is scaled. */
  readonly cell: number
  /** Under 1 the widget is drawn smaller than on the page, to be seen whole. */
  readonly scale: number
}

/** `room` is the width of the box; `cellPx` that of a cell on the page. */
export function previewGeometry(size: GridSize, room: number, cellPx: number): PreviewGeometry {
  const columns = Math.max(COLUMNS, size.w)
  const free = (room - (columns - 1) * GAP_PX) / columns
  // Up to four columns a cell gives way a little, as in a narrower window; more of them are scaled.
  const cell = size.w > COLUMNS ? cellPx : Math.max(1, Math.min(cellPx, free))
  const across = room / spanPx(size.w, cell)
  const down = spanPx(ROWS, ROW_PX) / spanPx(size.h, ROW_PX)
  return { columns, cell, scale: Math.min(1, across, down) }
}

interface CellsProps {
  readonly size: GridSize
  readonly geometry: PreviewGeometry
  readonly children: ReactNode
}

function Cells({ size, geometry, children }: CellsProps): ReactNode {
  const { columns, cell } = geometry
  const free = Array.from({ length: columns * ROWS }, (_, at) => ({
    x: at % columns,
    y: Math.floor(at / columns),
  })).filter(({ x, y }) => x >= size.w || y >= size.h)
  const template: CSSProperties = {
    gap: GAP_PX,
    gridTemplateColumns: `repeat(${columns}, ${cell}px)`,
    gridTemplateRows: `repeat(${ROWS}, ${ROW_PX}px)`,
  }
  return (
    // ui-check-ok: computed geometry
    <div className="grid justify-center" style={template}>
      {/* ui-check-ok: computed geometry */}
      <div style={{ gridColumn: `1 / span ${size.w}`, gridRow: `1 / span ${size.h}` }}>
        {children}
      </div>
      {free.map(({ x, y }) => (
        <div
          key={`${x}.${y}`}
          aria-hidden
          className="rounded-2xl border border-dashed border-border-strong"
          // ui-check-ok: computed geometry
          style={{ gridColumn: x + 1, gridRow: y + 1 }}
        />
      ))}
    </div>
  )
}

function Reduced({ size, geometry, children }: CellsProps): ReactNode {
  const { cell, scale } = geometry
  const width = spanPx(size.w, cell)
  const height = spanPx(size.h, ROW_PX)
  return (
    // ui-check-ok: computed geometry
    <div className="mx-auto" style={{ width: width * scale, height: height * scale }}>
      {/* ui-check-ok: computed geometry */}
      <div className="origin-top-left" style={{ width, height, transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  )
}

export interface StylePreviewProps {
  /** `null` while its device is read: its place is held. */
  readonly widget: DashboardWidget | null
  readonly size: GridSize
  /** The width of a cell of the page; `null` = not measured. */
  readonly cellPx: number | null
}

export function StylePreview({ widget, size, cellPx }: StylePreviewProps): ReactNode {
  const { t } = useTranslation()
  const { ref, size: room } = useElementSize<HTMLDivElement>()
  const geometry = room && previewGeometry(size, room.width, cellPx ?? USUAL_CELL_PX)
  const drawn = widget ? (
    <div className="h-full overflow-hidden rounded-2xl" inert>
      <PictureOnly.Provider value={true}>
        <WidgetCell widget={widget} size={size} />
      </PictureOnly.Provider>
    </div>
  ) : (
    <Skeleton className="h-full w-full rounded-2xl" />
  )
  const Frame = geometry && geometry.scale < 1 ? Reduced : Cells
  return (
    <div>
      <section
        aria-label={t('dashboards.style.preview', { w: size.w, h: size.h })}
        aria-busy={widget === null}
        className="rounded-xl border border-border-strong bg-background p-2 md:p-3"
      >
        {/* ui-check-ok: computed geometry */}
        <div ref={ref} style={{ height: spanPx(ROWS, ROW_PX) }}>
          {geometry && (
            <Frame size={size} geometry={geometry}>
              {drawn}
            </Frame>
          )}
        </div>
      </section>
      {geometry && geometry.scale < 1 && (
        <p className="pt-2 text-sm text-foreground-muted">{t('dashboards.style.reduced')}</p>
      )}
    </div>
  )
}
