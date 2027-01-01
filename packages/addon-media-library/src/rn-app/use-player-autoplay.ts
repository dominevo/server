/**
 * use-player-autoplay — the end of the file opens the next episode by itself, unless the person
 * closed the card, a sleep timer stops at the end of this one, or "Still watching?" asks first;
 * and when its card is due, with what it counts down.
 */
import { useEffect, type MutableRefObject } from 'react'
import { useConfirm } from '@dominevo/viewer-kit'
import {
  autoplayDue,
  countdownSeconds,
  nextCardVisible,
  shouldAskStillWatching,
  type CreditsMarker,
} from './media-next-episode.js'
import { sleepStopsAtEnd, type SleepTimer } from './media-sleep-timer.js'
import { useMediaT } from './use-media-t.js'

export interface PlayerAutoplayOptions {
  readonly ended: boolean
  readonly positionMs: number
  readonly durationMs: number
  readonly credits: CreditsMarker | null
  readonly hasNext: boolean
  /** The person's setting, and whether the card was closed on this episode. */
  readonly enabled: boolean
  readonly dismissed: boolean
  readonly stillWatching: boolean
  readonly stillWatchingAfter: number
  readonly sleep: SleepTimer
  /** A finger is held on the picture: nothing starts by itself under it, and nothing counts down. */
  readonly suspended: boolean
  /** Episodes that started by themselves in a row, this one included. */
  readonly autoplayed: MutableRefObject<number | null>
  /** Set once the end of this episode was dealt with; a replay clears it. */
  readonly handled: MutableRefObject<boolean>
  readonly goNext: (auto: boolean) => void
  /** The person answered: the streak ends. */
  readonly touched: () => void
}

export interface PlayerAutoplay {
  /** The card of the next episode is due. */
  readonly card: boolean
  /** What it counts down; `null` when nothing starts by itself. */
  readonly seconds: number | null
}

export function usePlayerAutoplay({
  ended,
  positionMs,
  durationMs,
  credits,
  hasNext,
  enabled,
  dismissed,
  stillWatching,
  stillWatchingAfter,
  sleep,
  suspended,
  autoplayed,
  handled,
  goNext,
  touched,
}: PlayerAutoplayOptions): PlayerAutoplay {
  const t = useMediaT()
  const confirm = useConfirm()
  useEffect(() => {
    if (suspended) return
    const due = ended || autoplayDue(positionMs, durationMs, credits)
    if (!due || !hasNext || !enabled || dismissed || handled.current) return
    // "Stop at the end of this episode": the next one does not start by itself.
    if (sleepStopsAtEnd(sleep)) return
    handled.current = true
    if (
      shouldAskStillWatching({
        enabled: stillWatching,
        after: stillWatchingAfter,
        autoplayed: autoplayed.current ?? 0,
      })
    ) {
      void confirm({
        title: t('media.player.stillWatching'),
        message: t('media.player.stillWatchingBody'),
        confirmLabel: t('media.player.stillWatchingContinue'),
        cancelLabel: t('media.player.stillWatchingStop'),
      }).then((yes) => {
        if (!yes) return
        touched()
        goNext(false)
      })
      return
    }
    goNext(true)
  }, [
    ended,
    positionMs,
    durationMs,
    credits,
    hasNext,
    enabled,
    dismissed,
    stillWatching,
    stillWatchingAfter,
    confirm,
    goNext,
    t,
    touched,
    sleep,
    suspended,
    autoplayed,
    handled,
  ])
  return {
    card: nextCardVisible({ positionMs, durationMs, ended, hasNext, dismissed, credits }),
    // "Stop at the end of this episode": nothing counts down to the next one.
    seconds:
      enabled && !suspended && !sleepStopsAtEnd(sleep)
        ? countdownSeconds(positionMs, durationMs, credits)
        : null,
  }
}
