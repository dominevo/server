/**
 * use-title-progress — the person's position in the title a page is about, kept current while the
 * page is looked at. The player reads its saved position once; a title page says where ANOTHER
 * device is ("Playing on …"), and that is only true for as long as the hub keeps saying it:
 *
 * - while the page is focused and the app in the foreground the position is re-read every
 *   `PROGRESS_REREAD_INTERVAL_MS`, and at once when the page comes back to the front with an old
 *   answer; out of focus nothing is asked;
 * - an answer is believed for `PROGRESS_CLAIM_LIFETIME_MS`. Past that with no newer one (nobody is
 *   looking, or the re-read failed) `fresh` is false and the page stops claiming a playback.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AppState, Platform } from 'react-native'
import { useIsFocused } from '@react-navigation/native'
import { PROGRESS_CLAIM_LIFETIME_MS } from '../progress-cadence.js'
import { bindForeground, isForeground, type ForegroundSources } from './media-foreground.js'
import type { MediaProgress } from './media-model.js'
import { useProgress } from './use-media.js'

export interface TitleProgress {
  /**
   * `null`: the hub answered that this person never began it. `undefined`: not known, because it
   * has not answered or could not. A re-read that fails keeps the last answer.
   */
  readonly data: MediaProgress | null | undefined
  /**
   * Where a TV may be told to start: `data` while it is young enough, else `undefined`. An old
   * answer that could not be read again is worth showing, but another device may have moved on.
   */
  readonly current: MediaProgress | null | undefined
  /** Not known, and the last ask failed: the page offers to ask again. */
  readonly failed: boolean
  readonly retry: () => void
  /** The answer is young enough to claim what it says is happening NOW. */
  readonly fresh: boolean
}

/** An answer taken at `answeredAt` (0: none) still speaks for the present at `now`. */
export function answerIsFresh(answeredAt: number, now: number): boolean {
  return answeredAt > 0 && now - answeredAt < PROGRESS_CLAIM_LIFETIME_MS
}

function foregroundSources(): ForegroundSources {
  return {
    appState: AppState,
    document: Platform.OS === 'web' && typeof document !== 'undefined' ? document : null,
  }
}

/** True while the app is in front of the person. */
export function useForeground(): boolean {
  const sources = useMemo(foregroundSources, [])
  const [foreground, setForeground] = useState(() => isForeground(sources))
  useEffect(() => bindForeground(sources, setForeground), [sources])
  return foreground
}

/** Re-renders when an answer taken at `answeredAt` stops being fresh. */
function useAnswerFresh(answeredAt: number): boolean {
  const [expired, setExpired] = useState(0)
  useEffect(() => {
    if (answeredAt <= 0) return
    const left = answeredAt + PROGRESS_CLAIM_LIFETIME_MS - Date.now()
    if (left <= 0) {
      setExpired(answeredAt)
      return
    }
    const timer = setTimeout(() => setExpired(answeredAt), left)
    return () => clearTimeout(timer)
  }, [answeredAt])
  return expired !== answeredAt && answerIsFresh(answeredAt, Date.now())
}

export function useTitleProgress(itemId: string | null): TitleProgress {
  const focused = useIsFocused()
  const foreground = useForeground()
  const query = useProgress(itemId, focused && foreground)
  const fresh = useAnswerFresh(query.dataUpdatedAt)
  const { refetch } = query
  const retry = useCallback((): void => void refetch(), [refetch])
  return {
    data: query.data,
    current: fresh ? query.data : undefined,
    failed: query.isError && query.data === undefined,
    retry,
    fresh,
  }
}
