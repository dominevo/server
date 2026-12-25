/**
 * use-file-download — one file handed to the person as a download: asked first when it is large, refused with its
 * cause. The browser streams it to disk itself; a phone goes through the viewer's downloader, which opens the
 * system panel.
 */
import { useCallback } from 'react'
import { Platform } from 'react-native'
import { useAuthHeaders, useConfirm, useHubUrl, useMediaDownload } from '@dominevo/viewer-kit'
import type { ShowProblem } from './NetProblem.js'
import { isLargeDownload, mimeOf } from './net-download.js'
import { formatSize } from './net-model.js'
import { problemOfError } from './net-problem.js'
import {
  browserDeliver,
  downloadShareFile,
  type DeliverFile,
  type ShareFileAddress,
} from './net-transfer.js'
import { useNetT } from './use-net-t.js'

const IS_WEB = Platform.OS === 'web'

export interface DownloadedFile {
  readonly address: ShareFileAddress
  readonly name: string
  readonly size: number | null
}

export function useFileDownload(tell: ShowProblem): (file: DownloadedFile) => Promise<void> {
  const t = useNetT()
  const confirm = useConfirm()
  const hubUrl = useHubUrl()
  const headers = useAuthHeaders()
  const kitDownload = useMediaDownload()
  return useCallback(
    async function download(file: DownloadedFile): Promise<void> {
      const deliver: DeliverFile = IS_WEB
        ? browserDeliver
        : ({ url, name, headers: auth }) =>
            kitDownload({
              url,
              fileName: name,
              mime: mimeOf(name),
              ...(auth === undefined ? {} : { headers: auth }),
            })
      if (isLargeDownload(file.size)) {
        const ok = await confirm({
          title: t('net.file.largeTitle', { size: formatSize(file.size) ?? '' }),
          message: t(IS_WEB ? 'net.file.largeMessage' : 'net.file.largeMessagePhone'),
          confirmLabel: t('net.file.download'),
        })
        if (!ok) return
      }
      try {
        await downloadShareFile({ hubUrl, headers, deliver }, file.address, file.name)
      } catch (err: unknown) {
        tell({ ...problemOfError('download', err), onRetry: () => void download(file) })
      }
    },
    [t, confirm, hubUrl, headers, kitDownload, tell],
  )
}
