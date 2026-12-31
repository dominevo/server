/**
 * use-player-headphones — headphones taken off pause the video; the same ones (or others) put back
 * start it again when that pause was theirs. Playing on another device, this phone's outputs change
 * nothing.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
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
  const [notice, setNotice] = useState<{ readonly kind: HeadphonesNotice } | null>(null)

  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(() => setNotice(null), HEADPHONES_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    memory.forget()
    setNotice(null)
  }, [itemId, elsewhere, memory])

  const disconnected = useCallback((): void => {
    const now = latest.current
    if (now.elsewhere || now.ended || isPaused.current) return
    isPaused.current = true
    memory.pausedByDisconnect()
    now.onPause()
    setNotice({ kind: 'disconnected' })
  }, [memory])

  useEffect(() => {
    let gone = false
    let subscription: { readonly remove: () => void } | null = null
    void loadMediaDevice().then((device) => {
      if (gone || device === null) return
      subscription = device.addOutputListener(({ connected }) => {
        const now = latest.current
        if (!connected || now.elsewhere || now.ended || !isPaused.current) return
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
  }, [memory])

  return { disconnected, forget: memory.forget, notice: notice?.kind ?? null }
}
