/**
 * use-bar-scrub — a finger on a seek bar: where it is while it drags and the position it is let go at.
 * Only a release seeks. A gesture the system took away, a bar that stops taking drags and a bar that
 * leaves the screen all let go without one, so the page never stays held.
 *
 * JavaScript never gives the finger up (`onPanResponderTerminationRequest`), but the native side can:
 * the iOS back swipe and a native scroll cancel the touch without asking. A page with such a bar turns
 * the back swipe off (`MediaPluginApp`), and one that scrolls stops scrolling while `onScrubbing` is true.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { PanResponder, type GestureResponderHandlers, type LayoutChangeEvent } from 'react-native'
import { scrubBegin, scrubEnd, scrubMove, type ScrubState } from './media-seek-gesture.js'
import { useLatest } from './use-latest.js'

export interface BarScrubOptions {
  readonly durationMs: number
  readonly onSeek: (ms: number) => void
  /** True from the touch until the finger is let go or lost. */
  readonly onScrubbing?: ((active: boolean) => void) | undefined
  /** Whether the bar takes a drag now; a drag under way ends without a seek when it stops. */
  readonly enabled?: boolean
}

export interface BarScrub {
  /** The finger's place in bar pixels, or `null` when nothing is dragged. */
  readonly x: number | null
  readonly width: number
  readonly onLayout: (e: LayoutChangeEvent) => void
  readonly handlers: GestureResponderHandlers
}

export function useBarScrub({
  durationMs,
  onSeek,
  onScrubbing,
  enabled = true,
}: BarScrubOptions): BarScrub {
  const trackWidth = useRef(0)
  const scrub = useRef<ScrubState | null>(null)
  const [x, setX] = useState<number | null>(null)
  const [width, setWidth] = useState(0)

  const begin = useLatest((at: number): void => {
    if (!enabled) return
    scrub.current = scrubBegin(at)
    setX(at)
    onScrubbing?.(true)
  })
  const move = useLatest((dx: number): void => {
    const next = scrubMove(scrub.current, dx)
    scrub.current = next
    setX(next === null ? null : next.x)
  })
  const finish = useLatest((commit: boolean): void => {
    if (scrub.current === null) return
    const target = scrubEnd(scrub.current, commit, trackWidth.current, durationMs)
    scrub.current = null
    setX(null)
    onScrubbing?.(false)
    if (target !== null) onSeek(target)
  })
  useEffect(() => {
    if (!enabled) finish(false)
  }, [enabled, finish])
  useEffect(() => () => finish(false), [finish])

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => begin(e.nativeEvent.locationX),
        onPanResponderMove: (_e, g) => move(g.dx),
        onPanResponderRelease: () => finish(true),
        onPanResponderTerminate: () => finish(false),
      }),
    [begin, move, finish],
  )
  const onLayout = useLatest((e: LayoutChangeEvent): void => {
    trackWidth.current = e.nativeEvent.layout.width
    setWidth(e.nativeEvent.layout.width)
  })
  return { x, width, onLayout, handlers: responder.panHandlers }
}
