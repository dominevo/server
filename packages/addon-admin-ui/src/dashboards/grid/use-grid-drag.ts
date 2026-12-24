/**
 * The pointer of the grid, from press to release. A mouse drags after a few pixels; a finger drags
 * after a long press, so a swipe scrolls the page. A corner has nothing to scroll and drags at once.
 */
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { GridPoint } from '../model/layout'
import { editOf, type Grab, type GridEdit, type GridLayout, type Pull } from './gestures'

const MOUSE_SLOP_PX = 4
const FINGER_SLOP_PX = 10
/** Shorter than the long press of the system, which opens its own menu. */
const LONG_PRESS_MS = 350
/** How near the top or bottom of the page a drag scrolls it, and how fast at most. */
const SCROLL_EDGE_PX = 56
const SCROLL_STEP_PX = 14

export interface GridDrag {
  readonly pull: Pull
  readonly edit: GridEdit
}

export interface GridDragOptions {
  readonly canvas: RefObject<HTMLElement | null>
  readonly layout: GridLayout
  readonly enabled: boolean
  readonly onEdit: (edit: GridEdit) => void
  /** A finger pressed an item for long and let go without moving. */
  readonly onHold: (grab: Grab) => void
}

export interface GridDragHandlers {
  readonly drag: GridDrag | null
  readonly press: (event: ReactPointerEvent<HTMLElement>, grab: Grab) => void
  /** Swallows the click a browser sends at the end of a drag. Goes on the canvas, capturing. */
  readonly onClickCapture: (event: ReactMouseEvent<HTMLElement>) => void
}

interface Session {
  readonly pointerId: number
  readonly grab: Grab
  readonly byFinger: boolean
  /** Where it was pressed: on the screen for the slop, on the canvas for the drag. */
  readonly screen: GridPoint
  readonly from: GridPoint
  readonly last: GridPoint
  readonly phase: 'pressed' | 'dragging'
  readonly moved: boolean
  readonly edit: GridEdit | null
}

function scrollerOf(element: HTMLElement): Element {
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY)) {
      return at
    }
  }
  return document.scrollingElement ?? document.documentElement
}

/** Pixels to scroll in this frame for a pointer at `y` on the screen. */
export function edgeScroll(y: number, top: number, bottom: number): number {
  const into = y < top + SCROLL_EDGE_PX ? y - top - SCROLL_EDGE_PX : y - bottom + SCROLL_EDGE_PX
  if (y >= top + SCROLL_EDGE_PX && y <= bottom - SCROLL_EDGE_PX) return 0
  return Math.max(-1, Math.min(1, into / SCROLL_EDGE_PX)) * SCROLL_STEP_PX
}

export function useGridDrag(options: GridDragOptions): GridDragHandlers {
  const { canvas, enabled } = options
  const { breakpoint } = options.layout
  const [drag, setDrag] = useState<GridDrag | null>(null)
  const latest = useRef(options)
  const session = useRef<Session | null>(null)
  const stop = useRef<() => void>(() => undefined)
  const swallowClick = useRef(false)

  useEffect(() => {
    latest.current = options
  })

  /** Works out the drag again: the pointer moved, or the page under it did. */
  const update = useCallback((): void => {
    const held = session.current
    const element = canvas.current
    if (held?.phase !== 'dragging' || !element) return
    const box = element.getBoundingClientRect()
    const pull: Pull = {
      grab: held.grab,
      from: held.from,
      at: { x: held.last.x - box.left, y: held.last.y - box.top },
      canvasWidth: box.width,
    }
    const next = editOf(latest.current.layout, pull, held.edit)
    if (!next) return
    // The same object while the cells are the same: the page is laid out again only when they change.
    const edit = JSON.stringify(next) === JSON.stringify(held.edit) && held.edit ? held.edit : next
    session.current = { ...held, edit }
    setDrag({ pull, edit })
  }, [canvas])

  const press = useCallback(
    (event: ReactPointerEvent<HTMLElement>, grab: Grab): void => {
      const element = canvas.current
      swallowClick.current = false
      if (!latest.current.enabled || !element || session.current) return
      if (event.button !== 0 || !event.isPrimary) return
      event.stopPropagation()
      const box = element.getBoundingClientRect()
      const screen = { x: event.clientX, y: event.clientY }
      session.current = {
        pointerId: event.pointerId,
        grab,
        byFinger: event.pointerType !== 'mouse',
        screen,
        from: { x: screen.x - box.left, y: screen.y - box.top },
        last: screen,
        phase: 'pressed',
        moved: false,
        edit: null,
      }

      let frame = 0
      const scroller = scrollerOf(element)
      const scroll = (): void => {
        const held = session.current
        if (!held) return
        const isPage = scroller === document.scrollingElement
        const view = scroller.getBoundingClientRect()
        const top = isPage ? 0 : Math.max(0, view.top)
        const bottom = isPage ? window.innerHeight : Math.min(window.innerHeight, view.bottom)
        const by = held.moved ? edgeScroll(held.last.y, top, bottom) : 0
        if (by !== 0) {
          scroller.scrollTop += by
          update()
        }
        frame = requestAnimationFrame(scroll)
      }
      const begin = (): void => {
        const held = session.current
        if (!held || held.phase === 'dragging') return
        session.current = { ...held, phase: 'dragging' }
        update()
        frame = requestAnimationFrame(scroll)
      }

      const onMove = (move: PointerEvent): void => {
        const held = session.current
        if (!held || move.pointerId !== held.pointerId) return
        const last = { x: move.clientX, y: move.clientY }
        const far = Math.hypot(last.x - held.screen.x, last.y - held.screen.y)
        const slop = held.byFinger ? FINGER_SLOP_PX : MOUSE_SLOP_PX
        session.current = { ...held, last, moved: held.moved || far > slop }
        if (held.phase === 'dragging') update()
        else if (far > slop) {
          if (held.byFinger && !held.grab.corner) end(false)
          else begin()
        }
      }
      const onUp = (up: PointerEvent): void => {
        if (up.pointerId === session.current?.pointerId) end(true)
      }
      const onCancel = (cancel: PointerEvent): void => {
        if (cancel.pointerId === session.current?.pointerId) end(false)
      }
      const onKey = (key: KeyboardEvent): void => {
        if (key.key !== 'Escape' || session.current?.phase !== 'dragging') return
        key.preventDefault()
        key.stopPropagation()
        end(false)
      }
      const onScroll = (): void => update()
      const onMenu = (menu: Event): void => {
        if (session.current?.byFinger) menu.preventDefault()
      }
      const wait =
        session.current.byFinger && !grab.corner
          ? window.setTimeout(begin, LONG_PRESS_MS)
          : undefined

      const end = (keep: boolean): void => {
        const held = session.current
        session.current = null
        stop.current = () => undefined
        window.clearTimeout(wait)
        cancelAnimationFrame(frame)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        window.removeEventListener('keydown', onKey, true)
        window.removeEventListener('scroll', onScroll, true)
        window.removeEventListener('contextmenu', onMenu, true)
        if (held?.phase !== 'dragging') return
        swallowClick.current = true
        setDrag(null)
        if (!keep) return
        if (!held.moved) latest.current.onHold(held.grab)
        else if (held.edit) latest.current.onEdit(held.edit)
      }
      stop.current = () => end(false)
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
      window.addEventListener('keydown', onKey, true)
      window.addEventListener('scroll', onScroll, true)
      window.addEventListener('contextmenu', onMenu, true)
    },
    [canvas, update],
  )

  // Leaving the editor, or a page that became narrower, ends the gesture without an edit.
  useEffect(() => () => stop.current(), [enabled, breakpoint])

  // The browser asks at the first touch whether the page may stop a scroll, so this has to be there
  // before the finger is.
  useEffect(() => {
    const element = canvas.current
    if (!element || !enabled) return undefined
    const holdStill = (event: TouchEvent): void => {
      if (session.current?.phase === 'dragging' && event.cancelable) event.preventDefault()
    }
    element.addEventListener('touchmove', holdStill, { passive: false })
    return () => element.removeEventListener('touchmove', holdStill)
  }, [canvas, enabled])

  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>): void => {
    // A key press on a button is a click too, with no count.
    if (!swallowClick.current || event.detail === 0) return
    swallowClick.current = false
    event.preventDefault()
    event.stopPropagation()
  }, [])

  return { drag, press, onClickCapture }
}
