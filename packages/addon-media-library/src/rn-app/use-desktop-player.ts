/**
 * use-desktop-player — what a computer adds to the player, on the web build only: the keyboard
 * (`media-player-keys` decides), the whole window in full screen, and whether the browser has
 * picture in picture; and, in any web window, the mouse that brings the controls back. In the
 * phone or tablet app every part is off and nothing is listened to.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { logger } from '@dominevo/viewer-kit'
import {
  isControlTarget,
  isTypingTarget,
  playerKeyAction,
  type PlayerKeyAction,
  type PlayerKeyContext,
} from './media-player-keys.js'

/** The pointer reports a move at most this often. */
const POINTER_THROTTLE_MS = 300

export interface DesktopPlayerOptions {
  /** A computer (a wide web window driven by a mouse): the keyboard and full screen are on. */
  readonly enabled: boolean
  readonly context: PlayerKeyContext
  readonly onAction: (action: PlayerKeyAction) => void
  /** A mouse moved over the page (any web window; a finger is the touch path's). */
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
  const web = page()
  const doc = enabled ? web : null

  // A mouse brings the controls back in any web window, a narrow one included.
  useEffect(() => {
    if (web === null) return
    let last = 0
    const onMove = (event: Event): void => {
      if ('pointerType' in event && event.pointerType === 'touch') return
      const now = Date.now()
      if (now - last < POINTER_THROTTLE_MS) return
      last = now
      latest.current.onPointer()
    }
    web.addEventListener('pointermove', onMove)
    return () => web.removeEventListener('pointermove', onMove)
  }, [web])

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
          // A dialog of the host (a question) is not the player's sheet: found on the page itself.
          inDialog:
            target?.closest('[role="dialog"], [aria-modal="true"]') != null ||
            doc.querySelector('[aria-modal="true"]') !== null,
          onControl: isControlTarget(
            target === null ? null : { tagName: target.tagName, role: target.getAttribute('role') },
          ),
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
    const onFullscreen = (): void => setFullscreen(doc.fullscreenElement !== null)
    doc.addEventListener('keydown', onKey)
    doc.addEventListener('fullscreenchange', onFullscreen)
    onFullscreen()
    return () => {
      doc.removeEventListener('keydown', onKey)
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
