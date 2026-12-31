/**
 * use-player-headphones — headphones taken off pause the video; wired or bluetooth ones put back
 * start it again when that pause was theirs. The disconnection is heard from the video component
 * (Android) and from the app's device module; an app without the module says nothing of a
 * reconnection. Away (in the background, not in picture in picture) nothing starts. Playing on
 * another device, this phone's outputs change nothing.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { loadMediaDevice } from './media-device.js'
import { createHeadphonesMemory } from './media-headphones.js'

/** The notice stays this long. */
export const HEADPHONES_NOTICE_MS = 2_500

export type HeadphonesNotice = 'disconnected' | 'connected'

export interface PlayerHeadphonesOptions {
  readonly itemId: string
  /** The player's own pause and end. */
  readonly paused: boolean
  readonly ended: boolean
  readonly elsewhere: boolean
  readonly onPause: () => void
  readonly onResume: () => void
}

export interface PlayerHeadphones {
  /** The video component's `onAudioBecomingNoisy`. */
  readonly disconnected: () => void
  /** The video component's `onPictureInPictureStatusChanged`. */
  readonly pictureInPicture: (status: { readonly isActive: boolean }) => void
  /** The person played, paused or jumped, a sleep timer ended, or the episode changed. */
  readonly forget: () => void
  readonly notice: HeadphonesNotice | null
}

export function usePlayerHeadphones(options: PlayerHeadphonesOptions): PlayerHeadphones {
  const { itemId, paused, elsewhere } = options
  const memory = useRef(createHeadphonesMemory(() => Date.now())).current
  const latest = useRef(options)
  latest.current = options
  // Ahead of the render: several events in a row see the pause the first one made.
  const isPaused = useRef(paused)
  isPaused.current = paused
  const inPicture = useRef(false)
  const [notice, setNotice] = useState<{ readonly kind: HeadphonesNotice } | null>(null)

  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(() => setNotice(null), HEADPHONES_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    memory.forget()
    inPicture.current = false
    setNotice(null)
  }, [itemId, elsewhere, memory])

  const pictureInPicture = useCallback(({ isActive }: { readonly isActive: boolean }): void => {
    inPicture.current = isActive
  }, [])
  /** Nobody is looking at the picture: a small window of it counts as looking. */
  const away = useCallback(
    (): boolean => AppState.currentState === 'background' && !inPicture.current,
    [],
  )

  const disconnected = useCallback((): void => {
    const now = latest.current
    if (now.elsewhere || now.ended || isPaused.current) return
    isPaused.current = true
    // Away, the player had already stopped: the disconnection is not why.
    if (away()) memory.forget()
    else memory.pausedByDisconnect()
    now.onPause()
    setNotice({ kind: 'disconnected' })
  }, [memory, away])

  useEffect(() => {
    let gone = false
    let subscription: { readonly remove: () => void } | null = null
    void loadMediaDevice().then((device) => {
      if (gone || device === null) return
      subscription = device.addOutputListener(({ connected, kind }) => {
        if (!connected) {
          disconnected()
          return
        }
        if (kind !== 'wired' && kind !== 'bluetooth') return
        // Nor does it start by itself on the way back.
        if (away()) {
          memory.forget()
          return
        }
        const now = latest.current
        if (now.elsewhere || now.ended || !isPaused.current) return
        if (!memory.takeResume()) return
        isPaused.current = false
        now.onResume()
        setNotice({ kind: 'connected' })
      })
    })
    return () => {
      gone = true
      subscription?.remove()
    }
  }, [memory, away, disconnected])

  return { disconnected, pictureInPicture, forget: memory.forget, notice: notice?.kind ?? null }
}
