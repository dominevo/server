/**
 * useWatchMenu — the state of the watched menu: `open` shows the sheet for one
 * level and, on a pick, runs the mark and re-asks every shelf and series page.
 */
import React, { useCallback, useMemo, useState } from 'react'
import { MediaWatchSheet, type MediaWatchTarget } from './components/MediaWatchSheet.js'
import type { ContinueRef } from './media-continuity.js'
import { markFailureNotice, type MarkOutcome, type WatchAction } from './media-watched.js'
import { watchlistMenuEntry, type WatchlistRef } from './media-watchlist.js'
import {
  useMediaProgressWriter,
  useRefreshMedia,
  useSeriesWatchActions,
  useToggleWatchlisted,
} from './use-media.js'
import { haptics } from '@dominevo/viewer-kit'
import { useDismissContinue } from './use-continue-dismiss.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

const BOTH: readonly WatchAction[] = ['watched', 'unwatched']

export interface WatchMenuRequest {
  readonly title: string
  /** The marks on offer, or how to find them when they are not at hand (opened once the answer is in; unknown keeps both). */
  readonly actions: readonly WatchAction[] | (() => Promise<readonly WatchAction[]>)
  /** Runs the mark and says what it did; a failure is shown, and the shelves are refreshed after it settles. */
  readonly run: (watched: boolean) => Promise<MarkOutcome>
  /** The item whose My list state the menu may flip; an episode (or none) offers no entry. */
  readonly watchlist?: WatchlistRef | null
  /** The tile of the Continue watching row the menu was opened on: it may be taken out of that row. */
  readonly continueOf?: ContinueRef
}

export interface WatchMenu {
  readonly open: (request: WatchMenuRequest) => void
  /** Runs one mark straight away (a pill button), with the same failure notice and refresh as the menu. */
  readonly apply: (run: WatchMenuRequest['run'], watched: boolean) => void
  readonly sheet: React.JSX.Element
  /** Marks one item (an episode, a movie or a whole series) through the hub. */
  readonly markItem: (itemId: string, watched: boolean) => Promise<unknown>
  /** The marks a series offers, from its seasons' counts (fetched, cached). */
  readonly seriesActions: (seriesId: string) => () => Promise<readonly WatchAction[]>
}

export function useWatchMenu(): WatchMenu {
  const writer = useMediaProgressWriter()
  const refresh = useRefreshMedia()
  const notice = useMediaNotice()
  const t = useMediaT()
  const [target, setTarget] = useState<MediaWatchTarget | null>(null)
  const markItem = writer.markWatched
  const seriesActions = useSeriesWatchActions()
  const toggleWatchlisted = useToggleWatchlisted()
  const dismissContinue = useDismissContinue()
  const apply = useCallback(
    (run: WatchMenuRequest['run'], watched: boolean): void => {
      void run(watched)
        .catch((): MarkOutcome => ({ failed: 1, total: 1 }))
        .then((outcome) => {
          const failure = markFailureNotice(outcome)
          if (failure !== null) notice({ title: t(failure.key, failure.values) })
        })
        .finally(refresh)
    },
    [refresh, notice, t],
  )
  const open = useCallback(
    (request: WatchMenuRequest): void => {
      haptics.tap()
      const ref = request.watchlist ?? null
      const entry = ref === null ? null : watchlistMenuEntry(ref)
      const continueOf = request.continueOf
      const show = (actions: readonly WatchAction[]): void => {
        if (actions.length === 0 && entry === null && continueOf === undefined) return
        setTarget({
          title: request.title,
          actions,
          onPick: (action) => apply(request.run, action === 'watched'),
          ...(ref !== null && entry !== null
            ? {
                watchlist: {
                  entry,
                  onPick: () => {
                    void toggleWatchlisted(ref.itemId, ref.on).then((outcome) => {
                      if (outcome === 'failed') notice({ title: t('media.watchlist.failed') })
                    })
                  },
                },
              }
            : {}),
          ...(continueOf !== undefined
            ? { removeContinue: { onPick: () => dismissContinue(continueOf) } }
            : {}),
        })
      }
      if (typeof request.actions !== 'function') show(request.actions)
      else void request.actions().then(show, () => show(BOTH))
    },
    [apply, toggleWatchlisted, dismissContinue, notice, t],
  )
  const sheet = useMemo(
    () => <MediaWatchSheet target={target} onClose={() => setTarget(null)} />,
    [target],
  )
  return { open, apply, sheet, markItem, seriesActions }
}
