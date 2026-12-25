/**
 * use-player-gestures — the player's touch layer: a tap toggles the controls, a
 * double tap on the left / right third seeks, a vertical swipe on the right
 * half moves the device volume. The decisions are pure (`media-player-gestures`);
 * this hook only wires them to a PanResponder.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PanResponder, type GestureResponderHandlers, type LayoutChangeEvent } from 'react-native'
import {
  createTapResolver,
  isVolumeGesture,
  type SeekDirection,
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
}: PlayerGesturesOptions): PlayerGestures {
  const latest = useRef({ enabled, onSingle, onSeek, onDouble })
  latest.current = { enabled, onSingle, onSeek, onDouble }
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
    let swiping = false
    let base: number | null = null
    return PanResponder.create({
      onStartShouldSetPanResponder: () => latest.current.enabled,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        startX = e.nativeEvent.locationX
        swiping = false
        base = null
      },
      onPanResponderMove: (_e, g) => {
        if (!swiping) {
          if (!volumeSwipeAvailable() || !isVolumeGesture(startX, size.current.width, g.dx, g.dy))
            return
          swiping = true
          void readVolume().then((level) => {
            base = level
          })
        }
        if (base === null) return
        const level = volumeAfterDrag(base, g.dy, size.current.height)
        writeVolume(level)
        setVolume(level)
      },
      onPanResponderRelease: (_e, g) => {
        if (swiping) {
          if (hideTimer.current !== null) clearTimeout(hideTimer.current)
          hideTimer.current = setTimeout(() => setVolume(null), VOLUME_HINT_MS)
          return
        }
        if (Math.abs(g.dx) < TAP_SLOP_PX && Math.abs(g.dy) < TAP_SLOP_PX)
          resolver.tap(startX, size.current.width)
      },
      // The system took the finger: the level reached stays, the hint does not.
      onPanResponderTerminate: () => {
        if (!swiping) return
        swiping = false
        base = null
        setVolume(null)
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
