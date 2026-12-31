/**
 * The kit's drag as its typings promise it, over pointer events: a movement along the box drags and
 * takes the press away, one across it scrolls, the value is sent at the release.
 */
import { useRef, useState } from 'react'

const SLOP = 5
/** The box is taken to be this long: a movement of one point is one part in a hundred of the way. */
const LENGTH = 100

interface Options {
  readonly value: number | null
  readonly min: number
  readonly max: number
  readonly disabled?: boolean
  readonly axis?: 'x' | 'y'
  readonly onCommit: (value: number) => void
}

interface Point {
  readonly clientX: number
  readonly clientY: number
}

export function useKitValueDrag({ value, min, max, disabled, onCommit, axis }: Options) {
  const down = useRef<Point | null>(null)
  const moved = useRef(false)
  const live = useRef<number | null>(null)
  const [dragged, setDragged] = useState<number | null>(null)
  const forget = (): void => {
    down.current = null
    live.current = null
    setDragged(null)
  }
  const handlers = {
    onPointerDown: ({ clientX, clientY }: Point) => {
      moved.current = false
      down.current = { clientX, clientY }
    },
    onPointerMove: ({ clientX, clientY }: Point) => {
      const from = down.current
      if (from === null || value === null) return
      // A tall box is dragged upwards: up is more.
      const dx = axis === 'y' ? from.clientY - clientY : clientX - from.clientX
      const dy = axis === 'y' ? clientX - from.clientX : clientY - from.clientY
      if (live.current === null && Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx)) {
        moved.current = true
        forget()
        return
      }
      if (live.current === null && Math.abs(dx) <= SLOP) return
      moved.current = true
      live.current = Math.min(max, Math.max(min, value + (dx / LENGTH) * (max - min)))
      setDragged(live.current)
    },
    onPointerUp: () => {
      const sent = live.current
      forget()
      if (sent !== null) onCommit(Math.round(sent))
    },
    onClickCapture: (event: { stopPropagation: () => void }) => {
      if (moved.current) event.stopPropagation()
    },
  }
  const shown = dragged === null ? value : Math.round(dragged)
  return {
    bind: () => ({ 'data-drag': true, ...(!disabled && handlers) }),
    shown,
    fraction: shown === null ? null : (shown - min) / (max - min),
    dragging: dragged !== null,
    length: LENGTH,
    cancel: forget,
  }
}
