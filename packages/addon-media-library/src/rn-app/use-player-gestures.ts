/**
 * use-player-gestures — the player's touch layer: a tap toggles the controls, a
 * double tap on the left / right third seeks, a vertical swipe at the right
 * edge moves the device volume, a sideways one at the top centre the screen
 * brightness. The decisions are pure (`media-player-gestures`); this hook only
 * wires them to a PanResponder.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PanResponder, type GestureResponderHandlers, type LayoutChangeEvent } from 'react-native'
import {
  brightnessSpan,
  createTapResolver,
  type SeekDirection,
  type SwipeKind,
  swipeKind,
  volumeAfterDrag,
} from './media-player-gestures.js'
import { readVolume, volumeSwipeAvailable, writeVolume } from './media-volume.js'

/** The volume bar stays this long after the last move. */
const VOLUME_HINT_MS = 900
/** A press that moves less than this is a tap. */
const TAP_SLOP_PX = 10

export interface PlayerGesturesOptions {
  /** Off while the screen is locked. */
  readonly enabled: boolean
  readonly onSingle: () => void
  readonly onSeek: (direction: SeekDirection) => void
  /** With a pointer: a double click (then no tap seeks). */
  readonly onDouble?: (() => void) | undefined
  /** The safe-area insets the zones are measured from. */
  readonly insets: { readonly top: number; readonly right: number }
  /**
   * The height of the top bar while it shows, else 0. A finger that lands on it reaches the picture
   * for the brightness swipe only: no tap and no volume swipe start there.
   */
  readonly barHeight: number
  readonly brightness: {
    readonly enabled: boolean
    readonly begin: () => void
    readonly move: (share: number) => void
    readonly end: () => void
  }
}

export interface PlayerGestures {
  readonly handlers: GestureResponderHandlers
  readonly onLayout: (e: LayoutChangeEvent) => void
  /** The level while a volume swipe is showing, else null. */
  readonly volume: number | null
  /** The last double-tap seek, for a brief hint; `at` changes on every seek. */
  readonly seekHint: {
    readonly direction: SeekDirection
    readonly at: number
  } | null
}

export function usePlayerGestures({
  enabled,
  onSingle,
  onSeek,
  onDouble,
  insets,
  barHeight,
  brightness,
}: PlayerGesturesOptions): PlayerGestures {
  const latest = useRef({ enabled, onSingle, onSeek, onDouble, insets, barHeight, brightness })
  latest.current = { enabled, onSingle, onSeek, onDouble, insets, barHeight, brightness }
  const pointer = onDouble !== undefined
  const size = useRef({ width: 0, height: 0 })
  const [volume, setVolume] = useState<number | null>(null)
  const [seekHint, setSeekHint] = useState<PlayerGestures['seekHint']>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const resolver = useMemo(
    () =>
      createTapResolver({
        onSingle: () => latest.current.onSingle(),
        onSeek: (direction) => {
          setSeekHint({ direction, at: Date.now() })
          latest.current.onSeek(direction)
        },
        ...(pointer ? { onDouble: () => latest.current.onDouble?.() } : {}),
      }),
    [pointer],
  )
  useEffect(
    () => () => {
      resolver.cancel()
      if (hideTimer.current !== null) clearTimeout(hideTimer.current)
    },
    [resolver],
  )

  const responder = useMemo(() => {
    let startX = 0
    let startY = 0
    let swiping: SwipeKind | null = null
    let base: number | null = null
    let onBar = false
    return PanResponder.create({
      onStartShouldSetPanResponder: () => latest.current.enabled,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        startX = e.nativeEvent.locationX
        startY = e.nativeEvent.locationY
        swiping = null
        base = null
        onBar = startY < latest.current.barHeight
      },
      onPanResponderMove: (_e, g) => {
        if (swiping === null) {
          swiping = swipeKind({
            startX,
            startY,
            width: size.current.width,
            dx: g.dx,
            dy: g.dy,
            insetTop: latest.current.insets.top,
            insetRight: latest.current.insets.right,
            volume: !onBar && volumeSwipeAvailable(),
            brightness: latest.current.brightness.enabled,
          })
          if (swiping === 'brightness') latest.current.brightness.begin()
          if (swiping === 'volume') {
            if (hideTimer.current !== null) clearTimeout(hideTimer.current)
            void readVolume().then((level) => {
              base = level
            })
          }
        }
        if (swiping === 'brightness') {
          latest.current.brightness.move(g.dx / brightnessSpan(size.current.width))
          return
        }
        if (swiping === null || base === null) return
        const level = volumeAfterDrag(base, g.dy, size.current.height)
        writeVolume(level)
        setVolume(level)
      },
      onPanResponderRelease: (_e, g) => {
        if (swiping === 'brightness') {
          latest.current.brightness.end()
          return
        }
        if (swiping === 'volume') {
          if (hideTimer.current !== null) clearTimeout(hideTimer.current)
          hideTimer.current = setTimeout(() => setVolume(null), VOLUME_HINT_MS)
          return
        }
        if (!onBar && Math.abs(g.dx) < TAP_SLOP_PX && Math.abs(g.dy) < TAP_SLOP_PX)
          resolver.tap(startX, size.current.width)
      },
      // The system took the finger: the level reached stays, the volume bar does not.
      onPanResponderTerminate: () => {
        if (swiping === 'brightness') latest.current.brightness.end()
        if (swiping === 'volume') setVolume(null)
        swiping = null
        base = null
      },
    })
  }, [resolver])

  const onLayout = useCallback((e: LayoutChangeEvent): void => {
    size.current = {
      width: e.nativeEvent.layout.width,
      height: e.nativeEvent.layout.height,
    }
  }, [])

  return { handlers: responder.panHandlers, onLayout, volume, seekHint }
}
