/**
 * use-player-controls — when the player's controls are on the picture. They fade a few seconds
 * after the last touch or pointer move while the picture plays; they stay while it is paused or
 * over, and for as long as a finger or the pointer holds a slider.
 */
import { useCallback, useEffect, useState } from 'react'

/** The controls fade after this long while playing. */
export const CONTROLS_HIDE_MS = 3_500

export interface PlayerControlsOptions {
  /** The picture is moving: not paused, not over. */
  readonly playing: boolean
}

export interface PlayerControls {
  readonly shown: boolean
  readonly show: () => void
  readonly hide: () => void
  readonly toggle: () => void
  /** Something was touched or moved: the wait before the fade starts again. */
  readonly keep: () => void
  /** A slider is being dragged (true) or was let go (false). */
  readonly hold: (holding: boolean) => void
}

export function usePlayerControls({ playing }: PlayerControlsOptions): PlayerControls {
  const [shown, setShown] = useState(true)
  const [holding, setHolding] = useState(false)
  // Bumped by every touch and pointer move: the controls fade this long after the last one.
  const [activity, setActivity] = useState(0)

  useEffect(() => {
    if (!shown || !playing || holding) return
    const timer = setTimeout(() => setShown(false), CONTROLS_HIDE_MS)
    return () => clearTimeout(timer)
  }, [shown, playing, holding, activity])

  const show = useCallback((): void => setShown(true), [])
  const hide = useCallback((): void => setShown(false), [])
  const toggle = useCallback((): void => setShown((on) => !on), [])
  const keep = useCallback((): void => setActivity((n) => n + 1), [])
  return { shown, show, hide, toggle, keep, hold: setHolding }
}
