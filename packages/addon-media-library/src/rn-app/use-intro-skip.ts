/**
 * useIntroSkip — what happens in an intro for the person signed in. The choice is theirs, not the
 * device's: two people on one tablet each keep their own. While who is signed in is not known the
 * default is read and nothing can be chosen.
 */
import { useCallback } from 'react'
import type { IntroSkipMode } from './media-next-episode.js'
import { introSkipFor, useMediaPrefsStore } from './media-prefs-store.js'
import { useMyUserId } from './use-media-cast.js'

export interface IntroSkipChoice {
  readonly mode: IntroSkipMode
  /** False until the hub said who is signed in. */
  readonly known: boolean
  readonly set: (mode: IntroSkipMode) => void
}

export function useIntroSkip(): IntroSkipChoice {
  const userId = useMyUserId()
  const mode = useMediaPrefsStore((s) => introSkipFor(s, userId))
  const write = useMediaPrefsStore((s) => s.setIntroSkip)
  const set = useCallback(
    (next: IntroSkipMode): void => {
      if (userId !== null) write(userId, next)
    },
    [userId, write],
  )
  return { mode, known: userId !== null, set }
}
