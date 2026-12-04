import { useCallback } from 'react'
import { useConfirm } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

export interface MediaNotice {
  readonly title: string
}

/**
 * A one-line notice ("could not mark it watched"). The kit offers the confirm dialog only, so the
 * notice is that dialog with an OK; nothing waits on its answer.
 */
export function useMediaNotice(): (notice: MediaNotice) => void {
  const confirm = useConfirm()
  const t = useMediaT()
  return useCallback(
    (notice) => {
      void confirm({
        title: notice.title,
        confirmLabel: t('media.common.ok'),
        cancelLabel: t('media.common.close'),
      })
    },
    [confirm, t],
  )
}
