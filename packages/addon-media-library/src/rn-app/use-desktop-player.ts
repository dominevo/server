/**
 * use-desktop-player — what a computer adds to the player, on the web build only: the keyboard
 * (`media-player-keys` decides), the pointer that brings the controls back, the whole window in
 * full screen, and whether the browser has picture in picture. On a phone or tablet app every
 * part is off and nothing is listened to.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { logger } from '@dominevo/viewer-kit'
import {
  isTypingTarget,
  playerKeyAction,
  type PlayerKeyAction,
  type PlayerKeyContext,
} from './media-player-keys.js'

/** The pointer reports a move at most this often. */
const POINTER_THROTTLE_MS = 300

export interface DesktopPlayerOptions {
  /** A wide web window: a computer. */
  readonly enabled: boolean
  readonly context: PlayerKeyContext
  readonly onAction: (action: PlayerKeyAction) => void
  /** The pointer moved over the page. */
  readonly onPointer: () => void
}

export interface DesktopPlayer {
  readonly fullscreen: boolean
  /** The browser (or the desktop app's window) lets a page fill the screen. */
  readonly fullscreenAvailable: boolean
  readonly toggleFullscreen: () => void
  /** The browser can float the picture over other windows. */
  readonly pipAvailable: boolean
}

const page = (): Document | null =>
  Platform.OS === 'web' && typeof document !== 'undefined' ? document : null

/** Enters or leaves full screen with the whole page, so the player's own controls stay. */
function toggle(doc: Document): void {
  const change =
    doc.fullscreenElement === null ? doc.documentElement.requestFullscreen() : doc.exitFullscreen()
  change.catch((error: unknown) => {
    logger.warn('media', 'full screen refused', { error: String(error) })
  })
}

export function useDesktopPlayer({
  enabled,
  context,
  onAction,
  onPointer,
}: DesktopPlayerOptions): DesktopPlayer {
  const latest = useRef({ context, onAction, onPointer })
  latest.current = { context, onAction, onPointer }
  const [fullscreen, setFullscreen] = useState(false)
  const doc = enabled ? page() : null

  useEffect(() => {
    if (doc === null) return
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const action = playerKeyAction(
        {
          key: event.key,
          shift: event.shiftKey,
          modified: event.ctrlKey || event.metaKey || event.altKey,
          typing: isTypingTarget(target),
          inDialog: target?.closest('[role="dialog"], [aria-modal="true"]') != null,
        },
        latest.current.context,
      )
      if (action === null) return
      // In full screen the browser takes Esc to leave it; the player stays.
      if (action.kind === 'exit' && doc.fullscreenElement !== null) return
      // Space and the arrows would also scroll the page or press the focused button.
      event.preventDefault()
      if (action.kind === 'fullscreen') toggle(doc)
      else latest.current.onAction(action)
    }
    let last = 0
    const onMove = (): void => {
      const now = Date.now()
      if (now - last < POINTER_THROTTLE_MS) return
      last = now
      latest.current.onPointer()
    }
    const onFullscreen = (): void => setFullscreen(doc.fullscreenElement !== null)
    doc.addEventListener('keydown', onKey)
    doc.addEventListener('pointermove', onMove)
    doc.addEventListener('fullscreenchange', onFullscreen)
    onFullscreen()
    return () => {
      doc.removeEventListener('keydown', onKey)
      doc.removeEventListener('pointermove', onMove)
      doc.removeEventListener('fullscreenchange', onFullscreen)
    }
  }, [doc])

  // Leaving the player leaves full screen: the next page is not a picture.
  useEffect(() => {
    if (doc === null) return
    return () => {
      if (doc.fullscreenElement !== null) void doc.exitFullscreen().catch(() => undefined)
    }
  }, [doc])

  const toggleFullscreen = useCallback((): void => {
    if (doc !== null) toggle(doc)
  }, [doc])

  return {
    fullscreen,
    fullscreenAvailable: doc !== null && doc.fullscreenEnabled === true,
    toggleFullscreen,
    pipAvailable: doc !== null && doc.pictureInPictureEnabled === true,
  }
}
