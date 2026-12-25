/**
 * use-continue-dismiss — "Remove from Continue watching". The title leaves the row at once and
 * the hub is told; nothing of what was watched is deleted, and playing the title again brings it
 * back. A hub that refuses, or one that has no such method, puts the row back and says so.
 */
import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useCapClient } from '@dominevo/viewer-kit'
import type { MediaContinueEntry } from '@dominevo/types'
import { isDismissAnswer, withoutContinue, type ContinueRef } from './media-continuity.js'
import { BROWSE_KEY, MEDIA_CAP, MEDIA_KEY } from './use-media.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

const CONTINUE_KEY = [...MEDIA_KEY, 'continue'] as const

export function useDismissContinue(): (removed: ContinueRef) => void {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const notice = useMediaNotice()
  const t = useMediaT()
  return useCallback(
    (removed) => {
      queryClient.setQueriesData<readonly MediaContinueEntry[]>(
        { queryKey: CONTINUE_KEY },
        (entries) => (entries === undefined ? entries : withoutContinue(entries, removed)),
      )
      const settle = (done: boolean): void => {
        if (!done) notice({ title: t('media.home.removeContinueFailed') })
        // the hub's own row, whether it removed the title or not
        void queryClient.invalidateQueries({ queryKey: CONTINUE_KEY })
        // the full list behind the row is read again when it is opened, not under the person's finger
        void queryClient.invalidateQueries({ queryKey: BROWSE_KEY, refetchType: 'none' })
      }
      client.mutate(MEDIA_CAP, 'dismissContinue', { itemId: removed.id }).then(
        (raw) => settle(isDismissAnswer(raw)),
        () => settle(false),
      )
    },
    [client, queryClient, notice, t],
  )
}
