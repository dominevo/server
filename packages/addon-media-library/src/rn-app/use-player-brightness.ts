/**
 * use-player-brightness — the player's brightness swipe: the level shown while a drag runs, the
 * person's level written again when the app is back in front, and the screen put back when the player
 * closes or plays elsewhere. The level outlives one episode's player, so the next one keeps it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import {
  createBrightnessControl,
  createSharedHold,
  type BrightnessDrag,
} from './media-brightness.js'
import { brightnessPort, loadMediaDevice, type MediaDeviceModule } from './media-device.js'

/** The pill stays this long after the last move. */
export const BRIGHTNESS_PILL_MS = 900

let device: MediaDeviceModule | null = null
const control = createBrightnessControl(brightnessPort(() => device))
const players = createSharedHold(control.release, (run) => setTimeout(run, 0))

export interface PlayerBrightness {
  /** The swipe exists: this app can set the screen, and the picture is on it. */
  readonly enabled: boolean
  readonly begin: () => void
  readonly move: (share: number) => void
  readonly end: () => void
  /** The level while the pill shows, else null. */
  readonly level: number | null
}

export function usePlayerBrightness({
  elsewhere,
}: {
  /** The title plays on another device: this screen is not the picture's. */
  readonly elsewhere: boolean
}): PlayerBrightness {
  const [available, setAvailable] = useState(false)
  const [level, setLevel] = useState<number | null>(null)
  const drag = useRef<BrightnessDrag | null>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)

  const stopTimer = useCallback((): void => {
    if (hideTimer.current !== null) clearTimeout(hideTimer.current)
    hideTimer.current = null
  }, [])
  const hideLater = useCallback((): void => {
    stopTimer()
    hideTimer.current = setTimeout(() => setLevel(null), BRIGHTNESS_PILL_MS)
  }, [stopTimer])

  useEffect(() => {
    mounted.current = true
    const letGo = players.take()
    void loadMediaDevice().then((loaded) => {
      if (loaded === null || !mounted.current) return
      device = loaded
      setAvailable(true)
    })
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') control.reapply()
    })
    return () => {
      mounted.current = false
      app.remove()
      stopTimer()
      letGo()
    }
  }, [stopTimer])

  useEffect(() => {
    if (!elsewhere) return
    control.release()
    drag.current = null
    setLevel(null)
  }, [elsewhere])

  const begin = useCallback((): void => {
    stopTimer()
    drag.current = control.begin((next) => {
      if (!mounted.current) return
      setLevel(next)
      // A read that answers after the finger left still shows, and goes like any other.
      if (drag.current === null) hideLater()
    })
  }, [stopTimer, hideLater])
  const move = useCallback((share: number): void => drag.current?.move(share), [])
  const end = useCallback((): void => {
    drag.current = null
    hideLater()
  }, [hideLater])

  return { enabled: available && !elsewhere, begin, move, end, level }
}
