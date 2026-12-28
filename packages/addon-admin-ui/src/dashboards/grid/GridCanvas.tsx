/**
 * The grid of a dashboard page. It holds no positions: it draws `sections`, reports what a gesture
 * asks for, and the layout model answers with new `sections`. While a drag lasts it draws what that
 * model would answer, so nothing moves twice.
 *
 * All widgets are children of one element, whatever their section, placed by their style: a widget
 * dragged to another section is the same element, with its React state, its focus and its video.
 *
 * While editing, what a widget draws is inert, and the selected one has the actions of the editor over
 * it. A widget that is not on the page yet is dragged in through the handle (`grabNew`).
 */
import {
  DASHBOARD_COLUMNS,
  type DashboardBreakpoint,
  type SectionPos,
} from '@dominevo/types/client'
import { cn } from '@dominevo/ui-library'
import {
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { type GridRect, type GridSize, readingOrder } from '../model/layout'
import {
  type ArrowHandler,
  FreePlace,
  Landing,
  NewWidgetGhost,
  placeOf,
  SectionFrame,
  WidgetFrame,
} from './GridParts'
import {
  type Box,
  canvasHeight,
  cellWidth,
  type PxRect,
  type SectionBox,
  type SectionBoxes,
  sectionBoxes,
  sectionNearest,
  widgetBox,
} from './geometry'
import {
  afterEdit,
  arrowEdit,
  findWidget,
  type Grab,
  type GridEdit,
  type GridLayout,
  ghostRect,
  NEW_WIDGET_ID,
  type NewWidgetGrab,
  samePlaces,
  type SizesOf,
  type WidthsOf,
} from './gestures'
import { newSectionBox, roomBox, roomRows } from './placeholders'
import { heldSizes, SizeMarks, sizeMarks } from './SizeMarks'
import { type GridDrag, useGridDrag } from './use-grid-drag'

export type NewWidgetOffer = Pick<NewWidgetGrab, 'offer' | 'label' | 'size'>

export interface GridCanvasHandle {
  /** Takes a widget that is not on the page yet, at the press of what offers it. */
  readonly grabNew: (event: PointerEvent<HTMLElement>, offer: NewWidgetOffer) => void
  /** The section nearest to the middle of the window, so to what the person is looking at. */
  readonly sectionInView: () => string | null
  /** How wide a cell is drawn, in px; `null` before the page is. */
  readonly cellPx: () => number | null
}

/** What an editor can add. With it the grid draws its free places. */
export interface GridAdditions {
  /** A new widget was let go there; `sectionId` is null on a page without sections. */
  readonly onDrop: (offer: string, sectionId: string | null, rect: GridRect) => void
  readonly onAddWidget: (sectionId: string) => void
  readonly onAddSection: () => void
}

export interface GridCanvasProps {
  readonly ref?: Ref<GridCanvasHandle>
  readonly sections: readonly SectionPos[]
  readonly breakpoint: DashboardBreakpoint
  readonly editing: boolean
  readonly selectedId: string | null
  /** `null` when the background was pressed. */
  readonly onSelect: (widgetId: string | null) => void
  /**
   * Each reports one finished gesture, only if it changes the layout. The new `sections` must be
   * set in the same update, or the item is seen going back to its old place first.
   */
  readonly onMoveWidget: (widgetId: string, toSectionId: string, rect: GridRect) => void
  readonly onResizeWidget: (widgetId: string, rect: GridRect) => void
  readonly onMoveSection: (sectionId: string, rect: GridRect) => void
  readonly onResizeSection: (sectionId: string, rect: GridRect) => void
  /** What a screen reader calls a widget: its title, or its kind when it has none. */
  readonly widgetName: (widgetId: string) => string
  /** Empty when the section has no title: its number is read then. */
  readonly sectionTitle: (sectionId: string) => string
  /** `size` while a corner of it is held, for one that has only some: the one it has now. */
  readonly renderWidget: (widgetId: string, size?: GridSize) => ReactNode
  readonly renderSectionHeader: (sectionId: string) => ReactNode
  readonly renderWidgetActions?: (widgetId: string) => ReactNode
  readonly additions?: GridAdditions
  /** The widths a widget can be resized to; without an answer, any. */
  readonly widthsOf?: WidthsOf
  /** The only sizes a widget can be resized to; without an answer, any. */
  readonly sizesOf?: SizesOf
}

const boxOf = ({ left, top, width, height }: PxRect): Box => ({
  left: { share: 0, px: left },
  width: { share: 0, px: width },
  top,
  height,
})

/** A section under the pointer, its content along with it. */
function shifted(box: SectionBox, ghost: PxRect): SectionBox {
  const frame = boxOf(ghost)
  const inset = box.content.left.px - box.left.px
  const { height } = box.content
  return {
    ...frame,
    content: {
      left: { share: 0, px: ghost.left + inset },
      width: { share: 0, px: ghost.width - 2 * inset },
      top: ghost.top + box.content.top - box.top,
      height,
    },
  }
}

interface Drawing {
  readonly sections: readonly SectionPos[]
  readonly boxes: SectionBoxes
  readonly ghost: PxRect | undefined
}

/** The box a widget is drawn in: its cells, or under the pointer when it is the one held. */
function drawnWidget(drawing: Drawing, id: string, held: Grab | undefined): Box | undefined {
  const { sections, boxes, ghost } = drawing
  if (held?.target === 'widget' && held.id === id && ghost) return boxOf(ghost)
  const placed = findWidget(sections, id)
  const cells = placed && boxes.get(placed.section.id)
  if (!placed || !cells) return undefined
  const carried = held?.target === 'section' && !held.corner && held.id === placed.section.id
  const box = carried && ghost ? shifted(cells, ghost) : cells
  return widgetBox(box, placed.item, placed.section.w)
}

function landingOf(drawing: Drawing, held: Grab): Box | undefined {
  if (held.target === 'section') return held.corner ? undefined : drawing.boxes.get(held.id)
  return drawnWidget(drawing, held.id, undefined)
}

function useDrawing(layout: GridLayout, drag: GridDrag | null, editing: boolean): Drawing {
  const edit = drag?.edit
  const sections = useMemo(() => (edit ? afterEdit(layout, edit) : layout.sections), [layout, edit])
  const boxes = useMemo(
    () => sectionBoxes(sections, DASHBOARD_COLUMNS[layout.breakpoint], editing, layout.minRows),
    [sections, layout.breakpoint, layout.minRows, editing],
  )
  return { sections, boxes, ghost: drag ? ghostRect(layout, drag.pull, drag.edit) : undefined }
}

interface FreePlacesProps {
  readonly layout: GridLayout
  readonly boxes: SectionBoxes
  readonly newSection: Box | undefined
  readonly additions: GridAdditions
}

function FreePlaces({ layout, boxes, newSection, additions }: FreePlacesProps): ReactNode {
  const { t } = useTranslation()
  const { sections, breakpoint, minRows = new Map() } = layout
  const narrow = breakpoint === 'phone'
  return (
    <>
      {sections.map((pos) => {
        const room = roomBox(pos, boxes, minRows)
        return (
          room && (
            <FreePlace
              key={pos.id}
              {...placeOf(room)}
              label={t(narrow ? 'dashboards.edit.addHere' : 'dashboards.edit.dragHere')}
              onPress={() => additions.onAddWidget(pos.id)}
            />
          )
        )
      })}
      {newSection && (
        <FreePlace
          {...placeOf(newSection)}
          label={t('dashboards.edit.newSection')}
          onPress={additions.onAddSection}
        />
      )}
    </>
  )
}

/** The ghost of a new widget, in pixels of the screen. */
function NewGhost({ drag, ghost }: { readonly drag: GridDrag; readonly ghost: PxRect }): ReactNode {
  const { grab, at } = drag.pull
  if (grab.target !== 'new') return null
  const left = ghost.left - at.x + drag.screen.x
  const top = ghost.top - at.y + drag.screen.y
  return <NewWidgetGhost {...ghost} label={grab.label} left={left} top={top} />
}

export function GridCanvas(props: GridCanvasProps): ReactNode {
  const { ref, breakpoint, editing, selectedId, onSelect, additions, widthsOf, sizesOf } = props
  const { onMoveWidget, onResizeWidget, onMoveSection, onResizeSection } = props
  const { t } = useTranslation()
  const hintId = useId()
  const sectionHintId = useId()
  const canvas = useRef<HTMLDivElement>(null)
  const hasRoom = additions !== undefined
  const layout = useMemo<GridLayout>(
    () => ({
      sections: props.sections,
      breakpoint,
      ...(hasRoom && { minRows: roomRows(props.sections, breakpoint) }),
      ...(widthsOf && { widthsOf }),
      ...(sizesOf && { sizesOf }),
    }),
    [props.sections, breakpoint, hasRoom, widthsOf, sizesOf],
  )

  const report = useCallback(
    (edit: GridEdit, grab?: Grab): void => {
      if (edit.kind === 'add-widget') {
        if (grab?.target === 'new') additions?.onDrop(grab.offer, edit.sectionId, edit.rect)
        return
      }
      if (samePlaces(layout.sections, afterEdit(layout, edit))) return
      switch (edit.kind) {
        case 'move-widget':
          return onMoveWidget(edit.id, edit.sectionId, edit.rect)
        case 'resize-widget':
          return onResizeWidget(edit.id, edit.rect)
        case 'move-section':
          return onMoveSection(edit.id, edit.rect)
        case 'resize-section':
          return onResizeSection(edit.id, edit.rect)
      }
    },
    [layout, additions, onMoveWidget, onResizeWidget, onMoveSection, onResizeSection],
  )
  // Read out: a widget with only some sizes does not grow by one cell.
  const [resized, setResized] = useState<GridSize | null>(null)
  const onArrow = useCallback<ArrowHandler>(
    (grab, key, resize) => {
      const edit = arrowEdit(layout, grab, key, resize)
      if (!edit) return
      if (edit.kind === 'resize-widget') setResized(edit.rect)
      report(edit)
    },
    [layout, report],
  )
  const onHold = useCallback(
    (grab: Grab): void => {
      if (grab.target === 'widget') onSelect(grab.id)
    },
    [onSelect],
  )
  const { drag, press } = useGridDrag({
    canvas,
    layout,
    enabled: editing,
    onEdit: report,
    onHold,
  })
  const drawing = useDrawing(layout, drag, editing)
  const newSection = useMemo(
    () =>
      layout.minRows && breakpoint !== 'phone'
        ? newSectionBox(layout.sections, breakpoint, layout.minRows)
        : undefined,
    [layout, breakpoint],
  )
  const held = drag?.pull.grab
  // One that has only some sizes is drawn at them, not under the pointer.
  const sizes = heldSizes(held, sizesOf)
  const free = sizes ? undefined : held
  const given = sizes && drag?.edit?.kind === 'resize-widget' ? drag.edit : undefined
  const landing = free && landingOf(drawing, free)
  const marks =
    sizes && held?.corner
      ? sizeMarks(layout.sections, drawing.boxes, sizes, { id: held.id, corner: held.corner })
      : []
  // In the order of the stored layout: a gesture never reorders the elements it is moving.
  const order = layout.sections
  useImperativeHandle(
    ref,
    () => ({
      grabNew: (event, offer) => press(event, { target: 'new', id: NEW_WIDGET_ID, ...offer }),
      sectionInView: () => {
        const top = canvas.current?.getBoundingClientRect().top ?? 0
        return sectionNearest(drawing.boxes, order, window.innerHeight / 2 - top)
      },
      cellPx: () => {
        const width = canvas.current?.getBoundingClientRect().width ?? 0
        return width === 0 ? null : cellWidth(width, DASHBOARD_COLUMNS[breakpoint])
      },
    }),
    [press, drawing.boxes, order, breakpoint],
  )

  return (
    <div
      ref={canvas}
      data-grid-canvas=""
      className={cn('relative w-full', drag && 'cursor-grabbing')}
      // ui-check-ok: computed geometry
      style={{
        // The free place keeps its room during a drag: the page would jump under the pointer.
        height: Math.max(
          canvasHeight(drawing.boxes),
          newSection ? newSection.top + newSection.height : 0,
        ),
      }}
      onClick={editing ? () => onSelect(null) : undefined}
    >
      {editing && (
        <div className="sr-only">
          <p id={hintId}>{t('dashboards.grid.hint')}</p>
          <p id={sectionHintId}>{t('dashboards.grid.sectionHint')}</p>
          <p role="status">
            {resized && t('dashboards.grid.size', { w: resized.w, h: resized.h })}
          </p>
        </div>
      )}
      {landing && <Landing {...placeOf(landing)} />}
      {marks.length > 0 && given && <SizeMarks marks={marks} current={given.rect} />}
      {drag && drawing.ghost && <NewGhost drag={drag} ghost={drawing.ghost} />}
      {editing && additions && !drag && (
        <FreePlaces
          layout={layout}
          boxes={drawing.boxes}
          newSection={newSection}
          additions={additions}
        />
      )}
      {order.flatMap((pos, index) => {
        const box = drawing.boxes.get(pos.id)
        const lifted = held?.target === 'section' && held.id === pos.id && !held.corner
        const frame = lifted && drawing.ghost ? boxOf(drawing.ghost) : box
        return [
          frame && (
            <SectionFrame
              key={`section:${pos.id}`}
              id={pos.id}
              title={props.sectionTitle(pos.id)}
              number={index + 1}
              {...placeOf(frame)}
              editing={editing}
              held={lifted}
              hintId={sectionHintId}
              render={props.renderSectionHeader}
              onPress={press}
              onArrow={onArrow}
            />
          ),
          ...pos.widgets.toSorted(readingOrder).map(({ id }) => {
            const place = drawnWidget(drawing, id, free)
            return (
              place && (
                <WidgetFrame
                  key={`widget:${id}`}
                  id={id}
                  name={props.widgetName(id)}
                  size={given?.id === id ? given.rect : undefined}
                  {...placeOf(place)}
                  editing={editing}
                  selected={editing && id === selectedId}
                  held={lifted || (held?.target === 'widget' && held.id === id)}
                  hintId={hintId}
                  render={props.renderWidget}
                  renderActions={props.renderWidgetActions}
                  onPress={press}
                  onSelect={onSelect}
                  onArrow={onArrow}
                />
              )
            )
          }),
        ]
      })}
    </div>
  )
}
