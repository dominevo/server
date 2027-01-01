import { useCallback } from 'react'
import { useNotice } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

export interface MediaNotice {
  readonly title: string
  readonly message?: string
}

/** A one-line notice ("could not mark it watched"): the kit's single-OK notice; nothing waits on its answer. */
export function useMediaNotice(): (notice: MediaNotice) => void {
  const notify = useNotice()
  const t = useMediaT()
  return useCallback(
    (notice) => {
      notify({
        title: notice.title,
        ...(notice.message === undefined ? {} : { message: notice.message }),
        dismissLabel: t('media.common.ok'),
      })
    },
    [notify, t],
  )
}
