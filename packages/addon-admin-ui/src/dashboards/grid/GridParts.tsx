/** What the grid draws: a widget in its place, the outline of a section, and what they are held by. */
import { cn } from '@dominevo/ui-library'
import { GripVertical, Plus } from 'lucide-react'
import {
  type CSSProperties,
  type DOMAttributes,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { type Box, HEADER_PX, toCss } from './geometry'
import type { GridSize } from '../model/layout'
import { type Arrow, type Corner, type Grab, type ItemGrab, isArrow } from './gestures'

export type PressHandler = (event: PointerEvent<HTMLElement>, grab: Grab) => void
export type ArrowHandler = (grab: ItemGrab, key: Arrow, resize: boolean) => void

/** A place on the canvas as plain values, so an item that stays is not drawn again. */
export interface Place {
  readonly left: string
  readonly width: string
  readonly top: number
  readonly height: number
}

export const placeOf = (box: Box): Place => ({
  left: toCss(box.left),
  width: toCss(box.width),
  top: box.top,
  height: box.height,
})

const styleOf = ({ left, width, top, height }: Place): CSSProperties => ({
  left,
  width,
  top,
  height,
})

/** While editing, everything but what is held slides to its new place. */
const SLIDE =
  'transition-[left,top,width,height] duration-200 ease-out motion-reduce:transition-none'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

const HOLDABLE = 'cursor-grab touch-manipulation select-none [-webkit-touch-callout:none]'

/** Put on what is pressed, not dragged, inside something that is dragged. */
export const STILL = { 'data-grid-still': '' } as const

function onArrowKey(event: KeyboardEvent, grab: ItemGrab, onArrow: ArrowHandler): void {
  if (event.target !== event.currentTarget || !isArrow(event.key)) return
  if (event.altKey || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  onArrow(grab, event.key, event.shiftKey)
}

const CORNERS: Readonly<Record<Corner, string>> = {
  nw: 'left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize',
  ne: 'right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize',
  sw: 'bottom-0 left-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize',
  se: 'bottom-0 right-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize',
}

const CORNER_NAMES: readonly Corner[] = ['nw', 'ne', 'sw', 'se']

interface CornersProps {
  readonly id: string
  readonly onPress: PressHandler
}

/** For the pointer only: the keyboard resizes with Shift and the arrows. */
function Corners({ id, onPress }: CornersProps): ReactNode {
  return CORNER_NAMES.map((corner) => (
    <span
      key={corner}
      aria-hidden
      data-corner={corner}
      className={cn(
        'absolute z-10 grid size-7 touch-none place-items-center pointer-coarse:size-10',
        CORNERS[corner],
      )}
      onPointerDown={(event) => onPress(event, { target: 'widget', id, corner })}
    >
      <span className="size-2.5 rounded-full bg-primary" />
    </span>
  ))
}

export interface WidgetFrameProps extends Place {
  readonly id: string
  readonly name: string
  readonly editing: boolean
  readonly selected: boolean
  readonly held: boolean
  readonly hintId: string
  readonly render: (widgetId: string, size?: GridSize) => ReactNode
  /** The size it is being given, while that is another than the one it is stored with. */
  readonly size?: GridSize | undefined
  /** What can be done with the widget, drawn over it while it is selected. */
  readonly renderActions?: ((widgetId: string) => ReactNode) | undefined
  readonly onPress: PressHandler
  readonly onSelect: (widgetId: string) => void
  readonly onArrow: ArrowHandler
}

export const WidgetFrame = memo(function WidgetFrame(props: WidgetFrameProps): ReactNode {
  const { id, size, editing, selected, held, hintId, render, renderActions } = props
  const { onPress, onSelect, onArrow } = props
  const grab: ItemGrab = { target: 'widget', id }
  const handlers: DOMAttributes<HTMLElement> = {
    onPointerDown: (event) => onPress(event, grab),
    onDragStart: (event) => event.preventDefault(),
    onClick: (event) => {
      event.stopPropagation()
      onSelect(id)
    },
    onKeyDown: (event) => {
      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault()
        onSelect(id)
      } else if (selected) onArrowKey(event, grab, onArrow)
    },
  }
  // One tree for both modes: entering the editor keeps the state of the widget.
  return (
    <div
      data-widget-id={id}
      className={cn(
        'absolute rounded-2xl',
        editing && [HOLDABLE, FOCUS],
        editing && !held && SLIDE,
        selected && 'z-10 outline-2 outline-primary',
        held && 'z-30 cursor-grabbing shadow-lg',
      )}
      // ui-check-ok: computed geometry
      style={styleOf(props)}
      {...(editing && {
        role: 'group',
        tabIndex: 0,
        'aria-label': props.name,
        'aria-current': selected,
        'aria-describedby': hintId,
        ...handlers,
      })}
    >
      {/* While editing a widget is a picture of itself: its buttons would act on the home. */}
      <div className="h-full overflow-hidden rounded-2xl" inert={editing}>
        {render(id, size)}
      </div>
      {editing && selected && <Corners id={id} onPress={onPress} />}
      {editing && selected && !held && renderActions && (
        <div
          {...STILL}
          className="absolute bottom-3 right-3 z-10 cursor-default"
          onClick={(event) => event.stopPropagation()}
        >
          {renderActions(id)}
        </div>
      )}
    </div>
  )
})

export interface SectionFrameProps extends Place {
  readonly id: string
  /** Empty when the section has no title: it is called by its number then. */
  readonly title: string
  readonly number: number
  readonly editing: boolean
  readonly held: boolean
  readonly hintId: string
  readonly render: (sectionId: string) => ReactNode
  readonly onPress: PressHandler
  readonly onArrow: ArrowHandler
}

export const SectionFrame = memo(function SectionFrame(props: SectionFrameProps): ReactNode {
  const { t } = useTranslation()
  const { id, editing, held, hintId, render, onPress, onArrow } = props
  const grab: ItemGrab = { target: 'section', id }
  return (
    <div
      data-section-box={id}
      className={cn(
        'absolute rounded-2xl',
        editing && 'border border-dashed border-border-strong',
        editing && !held && SLIDE,
        held && 'z-20 bg-background shadow-lg',
      )}
      // ui-check-ok: computed geometry
      style={styleOf(props)}
    >
      <div
        className={cn('flex items-center gap-1', editing && [HOLDABLE, 'mx-1.5 mt-1.5'])}
        // ui-check-ok: computed geometry, the rows start under this height
        style={{ height: HEADER_PX }}
        onPointerDown={editing ? (event) => onPress(event, grab) : undefined}
      >
        {editing && (
          // ui-check-ok: a drag handle owns its pointer and arrow keys, which Button does not pass through
          <button
            type="button"
            aria-label={
              props.title
                ? t('dashboards.grid.moveSection', { title: props.title })
                : t('dashboards.grid.moveSectionNumber', { number: props.number })
            }
            aria-describedby={hintId}
            className={cn(
              'grid h-7 w-5 shrink-0 cursor-grab place-items-center rounded-md text-foreground-subtle',
              FOCUS,
            )}
            onKeyDown={(event) => onArrowKey(event, grab, onArrow)}
          >
            <GripVertical className="size-4" aria-hidden />
          </button>
        )}
        <div className="h-full min-w-0 flex-1">{render(id)}</div>
      </div>
      {editing && (
        <span
          aria-hidden
          data-corner="se"
          className="absolute -bottom-2 -right-2 grid size-7 cursor-ew-resize touch-none place-items-end pointer-coarse:size-10"
          onPointerDown={(event) => onPress(event, { ...grab, corner: 'se' })}
        >
          <span className="mb-1 mr-1 size-4.5 rounded-br-lg border-b-3 border-r-3 border-foreground-subtle" />
        </span>
      )}
    </div>
  )
})

/** The cells where what is held will land. */
export function Landing(place: Place): ReactNode {
  return (
    <div
      aria-hidden
      className="absolute rounded-2xl border-2 border-dashed border-primary bg-primary/10"
      // ui-check-ok: computed geometry
      style={styleOf(place)}
    />
  )
}

export interface FreePlaceProps extends Place {
  readonly label: string
  readonly onPress: () => void
}

/** An empty place that takes something: pressed, it asks what. */
export function FreePlace({ label, onPress, ...place }: FreePlaceProps): ReactNode {
  return (
    // ui-check-ok: a dashed cell of the grid, not a button of the library
    <button
      type="button"
      className={cn(
        'absolute flex cursor-pointer items-center justify-center gap-2.5 rounded-2xl border border-dashed border-border-strong text-sm font-semibold text-foreground-muted transition-colors hover:text-foreground',
        FOCUS,
      )}
      // ui-check-ok: computed geometry
      style={styleOf(place)}
      onClick={(event) => {
        event.stopPropagation()
        onPress()
      }}
    >
      <Plus className="size-4" aria-hidden />
      {label}
    </button>
  )
}

export interface NewWidgetGhostProps {
  readonly label: string
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** A widget not added yet, under the pointer. Fixed: it may be anywhere on the screen. */
export function NewWidgetGhost({ label, ...rect }: NewWidgetGhostProps): ReactNode {
  return (
    <div
      aria-hidden
      data-new-widget=""
      className="pointer-events-none fixed z-50 grid place-items-center rounded-2xl border border-border-strong bg-surface p-3 text-sm font-semibold text-foreground opacity-90 shadow-lg"
      // ui-check-ok: computed geometry
      style={rect}
    >
      <span className="max-w-full truncate">{label}</span>
    </div>
  )
}
