/**
 * useBarGesture — the hand on a bar that sends a device command, on a page that scrolls.
 *
 * A mouse or a pen takes the bar at once. A finger takes it only when it moves sideways first, or
 * rests for `HOLD_MS`: a movement that starts up or down is a scroll and never changes the value,
 * on an upright bar too. A tap sets the value under it, unless the page was still scrolling. A touch
 * the browser takes back (`pointercancel`) sends nothing.
 */
import {
  type PointerEvent,
  type RefCallback,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { DRAG_SETTLE_MS } from './use-drag-value'

const SLOP_PX = 8
export const HOLD_MS = 200
/** A touch this soon after a scroll stops the page: it is not a tap on what it landed on. */
export const SCROLL_REST_MS = 150

export interface BarGestureOptions {
  /** The value the hub serves; `null` = not reported. */
  readonly value: number | null
  readonly min: number
  readonly max: number
  readonly step: number
  readonly orientation?: 'horizontal' | 'vertical'
  readonly disabled?: boolean
  /** The bar is this many equal steps: a finger picks the one under it, and the near end is `min`. */
  readonly segments?: number
  /** Sends the command, once per release. `false` = it did not run, and the served value is back. */
  readonly onCommit: (value: number) => Promise<boolean> | void
}

export interface BarHandlers {
  readonly ref: RefCallback<HTMLDivElement>
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void
  readonly onPointerUp: (event: PointerEvent<HTMLElement>) => void
  readonly onPointerCancel: () => void
}

export interface BarGesture {
  readonly shown: number | null
  /** Shows a value without sending it (a key held down). */
  readonly move: (value: number) => void
  /** Sends the value last shown by `move`, if any. */
  readonly commit: () => void
  readonly reset: () => void
  readonly handlers: BarHandlers
}

type Local =
  | { readonly phase: 'moving'; readonly value: number }
  | { readonly phase: 'sent'; readonly value: number; readonly before: number | null }

interface Hand {
  readonly id: number
  readonly x: number
  readonly y: number
  readonly held: boolean
}

/** `min` + a whole number of steps, inside the range. */
export function onStep(value: number, min: number, max: number, step: number): number {
  const stepped = step > 0 ? min + Math.round((value - min) / step) * step : value
  return Number(Math.min(max, Math.max(min, stepped)).toFixed(4))
}

let lastScroll = Number.NEGATIVE_INFINITY
let watchers = 0
const noteScroll = (): void => {
  lastScroll = performance.now()
}

/** One listener for every bar on the page. */
function useScrollWatch(): void {
  useEffect(() => {
    if (watchers++ === 0) window.addEventListener('scroll', noteScroll, true)
    return () => {
      if (--watchers > 0) return
      window.removeEventListener('scroll', noteScroll, true)
      lastScroll = Number.NEGATIVE_INFINITY
    }
  }, [])
}

export function useBarGesture(options: BarGestureOptions): BarGesture {
  const { value } = options
  const [local, setLocal] = useState<Local | null>(null)
  const localRef = useRef<Local | null>(null)
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })
  const hand = useRef<Hand | null>(null)
  const holding = useRef<ReturnType<typeof setTimeout> | null>(null)
  const settling = useRef<ReturnType<typeof setTimeout> | null>(null)
  useScrollWatch()

  const show = useCallback((next: Local | null): void => {
    localRef.current = next
    setLocal(next)
  }, [])
  const reset = useCallback(() => show(null), [show])
  const move = useCallback(
    (wanted: number): void => {
      const { min, max, step } = latest.current
      show({ phase: 'moving', value: onStep(wanted, min, max, step) })
    },
    [show],
  )
  const commit = useCallback((): void => {
    const current = localRef.current
    if (current?.phase !== 'moving') return
    const sent: Local = { phase: 'sent', value: current.value, before: latest.current.value }
    show(sent)
    const drop = (): void => {
      if (localRef.current === sent) show(null)
    }
    const settle = (): void => {
      if (settling.current !== null) clearTimeout(settling.current)
      settling.current = setTimeout(drop, DRAG_SETTLE_MS)
    }
    const answer = latest.current.onCommit(current.value)
    if (answer) void answer.then((ran) => (ran ? settle() : drop()), drop)
    else settle()
  }, [show])

  // The hub answered: what was sent, or something else than before the release.
  useEffect(() => {
    if (local?.phase === 'sent' && (value === local.value || value !== local.before)) show(null)
  }, [value, local, show])

  const release = useCallback((): void => {
    if (holding.current !== null) clearTimeout(holding.current)
    holding.current = null
    hand.current = null
  }, [])
  useEffect(
    () => () => {
      release()
      if (settling.current !== null) clearTimeout(settling.current)
    },
    [release],
  )

  const element = useRef<HTMLDivElement | null>(null)
  const moveTo = useCallback(
    (x: number, y: number): void => {
      const box = element.current?.getBoundingClientRect()
      if (!box) return
      const { min, max, orientation, segments } = latest.current
      const along =
        orientation === 'vertical'
          ? (box.bottom - y) / (box.height || 1)
          : (x - box.left) / (box.width || 1)
      const at = Math.min(1, Math.max(0, along))
      // Rounding would make the lower half of the first step "off".
      const fraction = segments === undefined ? at : Math.ceil(at * segments) / segments
      move(min + fraction * (max - min))
    },
    [move],
  )

  const ref = useCallback((node: HTMLDivElement | null) => {
    element.current = node
    if (!node) return undefined
    // Not passive: once the finger holds the bar the page must not scroll under it.
    const keepPage = (event: TouchEvent): void => {
      if (hand.current?.held === true && event.cancelable) event.preventDefault()
    }
    node.addEventListener('touchmove', keepPage, { passive: false })
    return () => {
      node.removeEventListener('touchmove', keepPage)
      element.current = null
    }
  }, [])

  const hold = (event: PointerEvent<HTMLElement>): void => {
    hand.current = { id: event.pointerId, x: event.clientX, y: event.clientY, held: true }
    element.current?.setPointerCapture?.(event.pointerId)
  }

  const handlers: BarHandlers = {
    ref,
    onPointerDown: (event) => {
      if (options.disabled === true || event.button !== 0 || hand.current !== null) return
      const { pointerId: id, clientX: x, clientY: y, pointerType } = event
      if (pointerType !== 'touch') {
        hold(event)
        moveTo(x, y)
        return
      }
      if (performance.now() - lastScroll < SCROLL_REST_MS) return
      hand.current = { id, x, y, held: false }
      holding.current = setTimeout(() => {
        if (hand.current?.id !== id) return
        hand.current = { id, x, y, held: true }
        // The value first: some browsers refuse the capture of a finger they already gave this bar.
        moveTo(x, y)
        element.current?.setPointerCapture?.(id)
      }, HOLD_MS)
    },
    onPointerMove: (event) => {
      const at = hand.current
      if (at?.id !== event.pointerId) return
      const { clientX: x, clientY: y } = event
      if (!at.held) {
        const across = Math.abs(x - at.x)
        const down = Math.abs(y - at.y)
        if (Math.max(across, down) < SLOP_PX) return
        release()
        if (down >= across) return
        hold(event)
      }
      moveTo(x, y)
    },
    onPointerUp: (event) => {
      if (hand.current?.id !== event.pointerId) return
      moveTo(event.clientX, event.clientY)
      release()
      commit()
    },
    onPointerCancel: () => {
      if (hand.current === null) return
      release()
      reset()
    },
  }
  return { shown: local?.value ?? value, move, commit, reset, handlers }
}
