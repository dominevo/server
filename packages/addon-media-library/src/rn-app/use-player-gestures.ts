/**
 * use-player-gestures — the player's touch layer: a tap toggles the controls, a
 * double tap on the left / right third seeks, a vertical swipe at the right
 * edge moves the device volume, a sideways one at the top centre the screen
 * brightness, a finger held on a side of the picture moves through the film. The decisions are
 * pure (`media-player-gestures`); this hook only wires them to a PanResponder.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PanResponder, type GestureResponderHandlers, type LayoutChangeEvent } from 'react-native'
import {
  brightnessSpan,
  createTapResolver,
  HOLD_DELAY_MS,
  holdDirection,
  type SeekDirection,
  type SurfaceBand,
  type SwipeKind,
  type TapPoint,
  swipeKind,
  volumeAfterDrag,
} from './media-player-gestures.js'
import { readVolume, volumeSwipeAvailable, writeVolume } from './media-volume.js'

/** The volume bar stays this long after the last move. */
const VOLUME_HINT_MS = 900
/** A press that moves less than this is a tap. */
const TAP_SLOP_PX = 10

/** What a held finger starts and ends; `begin` says no while nothing can be sought. */
export interface PlayerHoldTouch {
  readonly begin: (direction: SeekDirection) => boolean
  /** `commit` false: the system took the finger, the film stays where it is. */
  readonly release: (commit: boolean) => void
}

export interface PlayerGesturesOptions {
  /** Off while the screen is locked. */
  readonly enabled: boolean
  /** A single tap, and where it landed on the surface. */
  readonly onSingle: (at: TapPoint) => void
  readonly onSeek: (direction: SeekDirection) => void
  /** With a pointer: a double click (then no tap seeks). */
  readonly onDouble?: (() => void) | undefined
  /** The safe-area insets the zones are measured from. */
  readonly insets: { readonly top: number; readonly right: number; readonly left: number }
  /** A finger held on a side of the picture; never with a pointer. */
  readonly hold?: PlayerHoldTouch | undefined
  /** Where the picture is on the surface when it does not cover it. */
  readonly band?: SurfaceBand | null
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
  hold,
  band = null,
}: PlayerGesturesOptions): PlayerGestures {
  const now = { enabled, onSingle, onSeek, onDouble, insets, barHeight, brightness, hold, band }
  const latest = useRef(now)
  latest.current = now
  const pointer = onDouble !== undefined
  const size = useRef({ width: 0, height: 0 })
  const [volume, setVolume] = useState<number | null>(null)
  const [seekHint, setSeekHint] = useState<PlayerGestures['seekHint']>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const tappedAt = useRef<TapPoint>({ x: 0, y: 0 })
  const resolver = useMemo(
    () =>
      createTapResolver({
        onSingle: () => latest.current.onSingle(tappedAt.current),
        onSeek: (direction) => {
          setSeekHint({ direction, at: Date.now() })
          latest.current.onSeek(direction)
        },
        ...(pointer ? { onDouble: () => latest.current.onDouble?.() } : {}),
      }),
    [pointer],
  )
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dropHoldTimer = useCallback((): void => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current)
    holdTimer.current = null
  }, [])
  useEffect(
    () => () => {
      dropHoldTimer()
      resolver.cancel()
      if (hideTimer.current !== null) clearTimeout(hideTimer.current)
    },
    [resolver, dropHoldTimer],
  )

  const responder = useMemo(() => {
    let startX = 0
    let startY = 0
    let swiping: SwipeKind | null = null
    let base: number | null = null
    let onBar = false
    let holding = false
    return PanResponder.create({
      onStartShouldSetPanResponder: () => latest.current.enabled,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        startX = e.nativeEvent.locationX
        startY = e.nativeEvent.locationY
        swiping = null
        base = null
        onBar = startY < latest.current.barHeight
        holding = false
        dropHoldTimer()
        const direction =
          onBar || latest.current.onDouble !== undefined
            ? null
            : holdDirection({
                x: startX,
                y: startY,
                width: size.current.width,
                band: latest.current.band,
                insetLeft: latest.current.insets.left,
              })
        if (direction === null || latest.current.hold === undefined) return
        holdTimer.current = setTimeout(() => {
          holdTimer.current = null
          if (latest.current.hold?.begin(direction) !== true) return
          holding = true
          resolver.cancel()
        }, HOLD_DELAY_MS)
      },
      onPanResponderMove: (_e, g) => {
        // A held finger moves through the film and does nothing else, however it wanders.
        if (holding) return
        if (Math.abs(g.dx) >= TAP_SLOP_PX || Math.abs(g.dy) >= TAP_SLOP_PX) dropHoldTimer()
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
          // A swipe is recognised before the press stops being a tap: from here it is no hold.
          if (swiping !== null) dropHoldTimer()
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
        dropHoldTimer()
        // Whatever else the finger was, the volume bar it showed goes after it.
        if (swiping === 'volume') {
          if (hideTimer.current !== null) clearTimeout(hideTimer.current)
          hideTimer.current = setTimeout(() => setVolume(null), VOLUME_HINT_MS)
        }
        if (holding) {
          holding = false
          latest.current.hold?.release(true)
          return
        }
        if (swiping === 'brightness') {
          latest.current.brightness.end()
          return
        }
        if (swiping === 'volume') return
        if (!onBar && Math.abs(g.dx) < TAP_SLOP_PX && Math.abs(g.dy) < TAP_SLOP_PX) {
          tappedAt.current = { x: startX, y: startY }
          resolver.tap(startX, size.current.width)
        }
      },
      // The system took the finger: the level reached stays, the volume bar does not.
      onPanResponderTerminate: () => {
        dropHoldTimer()
        if (holding) latest.current.hold?.release(false)
        holding = false
        if (swiping === 'brightness') latest.current.brightness.end()
        if (swiping === 'volume') setVolume(null)
        swiping = null
        base = null
      },
    })
  }, [resolver, dropHoldTimer])

  const onLayout = useCallback((e: LayoutChangeEvent): void => {
    size.current = {
      width: e.nativeEvent.layout.width,
      height: e.nativeEvent.layout.height,
    }
  }, [])

  return { handlers: responder.panHandlers, onLayout, volume, seekHint }
}
