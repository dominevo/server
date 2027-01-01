/**
 * use-player-leave — what the player does as the person leaves it: the position is written on exit
 * and when the app goes out of sight, a page opened over it stops the picture, and a phone goes back to its portrait lock.
 */
import { useEffect, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import { useIsFocused } from '@react-navigation/native'
import { kitOrientation } from '@dominevo/viewer-kit'
import { bindBackgroundFlush } from './media-background-flush.js'

/** The shortest side from which a screen is a tablet, which keeps its free rotation after the player. */
const TABLET_MIN_SIDE = 768

export interface PlayerLeaveOptions {
  /** Writes where the picture is; a new function is a new playback. */
  readonly flush: () => void
  /** Re-asks the pages behind the player. */
  readonly refresh: () => void
  readonly screenMinSide: number
  /** Another page was opened over the player, which stays mounted under it. */
  readonly onCovered: () => void
}

export function usePlayerLeave({
  flush,
  refresh,
  screenMinSide,
  onCovered,
}: PlayerLeaveOptions): void {
  // Nobody watches a picture under another page: it stops there, and waits for the person's play.
  const focused = useIsFocused()
  const covered = useRef(onCovered)
  covered.current = onCovered
  useEffect(() => {
    if (!focused) covered.current()
  }, [focused])

  // Free rotation while playing; leaving restores the portrait lock on a phone only
  // (the lock is app-wide — the same rule as the camera wall).
  useEffect(() => {
    if (Platform.OS === 'web') return
    void kitOrientation.unlock()
    return () => {
      if (screenMinSide < TABLET_MIN_SIDE) void kitOrientation.lockPortrait()
    }
  }, [screenMinSide])

  // Exit always writes where the person got to.
  useEffect(
    () => () => {
      flush()
      refresh()
    },
    [flush, refresh],
  )

  // Leaving the foreground never runs the cleanup above: write the position now.
  useEffect(
    () =>
      bindBackgroundFlush({
        appState: AppState,
        document: Platform.OS === 'web' && typeof document !== 'undefined' ? document : null,
        flush,
      }),
    [flush],
  )
}
