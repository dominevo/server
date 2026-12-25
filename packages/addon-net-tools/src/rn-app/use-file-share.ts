/**
 * use-file-share — one file sent through the system panel, one at a time: the copy comes with its progress and can
 * be cancelled, and nothing of it stays on the device. A browser may want a new tap once the copy is there.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform } from 'react-native'
import {
  useAuthHeaders,
  useConfirm,
  useHubUrl,
  useKitShareMedia,
  type KitShareMedia,
} from '@dominevo/viewer-kit'
import type { ShowProblem } from './NetProblem.js'
import { isLargeDownload, mimeOf } from './net-download.js'
import { formatSize } from './net-model.js'
import { problemOf, problemOfError } from './net-problem.js'
import { checkShareFile, planePath } from './net-transfer.js'
import { canOfferShare, shareEnd, startShare, type FileShare } from './share-file.js'
import type { DownloadedFile } from './use-file-download.js'
import { useNetT } from './use-net-t.js'

const NO_SHARE: KitShareMedia = { share: () => Promise.resolve('failed') }
/** The kit export exists or not for the whole life of the bundle, so the hook order never changes. */
const useShareMedia: () => KitShareMedia =
  typeof useKitShareMedia === 'function' ? useKitShareMedia : () => NO_SHARE

export interface FileSharing {
  readonly share: FileShare | null
  readonly canShare: (file: Pick<DownloadedFile, 'name' | 'size'>) => boolean
  readonly send: (file: DownloadedFile) => void
  /** The tap the browser asked for, on a copy that is ready. */
  readonly sendReady: () => void
  readonly cancel: () => void
}

interface Running {
  readonly file: DownloadedFile
  readonly stop: AbortController
}

export function useFileShare(tell: ShowProblem): FileSharing {
  const t = useNetT()
  const confirm = useConfirm()
  const hubUrl = useHubUrl()
  const headers = useAuthHeaders()
  const kit = useShareMedia()
  const [share, setShare] = useState<FileShare | null>(null)
  const running = useRef<Running | null>(null)

  const copy = useCallback(
    async function copy(file: DownloadedFile, tapped: boolean): Promise<void> {
      if (kit.shareTemporary === undefined) return
      running.current?.stop.abort()
      const mine: Running = { file, stop: new AbortController() }
      running.current = mine
      const isMine = (): boolean => running.current === mine
      const over = (): void => {
        if (!isMine()) return
        running.current = null
        setShare(null)
      }
      const start = startShare(file.address, file.name, file.size)
      setShare(start)
      const again = (): void => void copy(file, false)
      try {
        // The panel's own failure names no cause: the plane is asked first. Not after a tap on a copy that is
        // ready: the browser opens its panel only right after it.
        const url = tapped
          ? hubUrl(planePath('download', file.address))
          : (await checkShareFile({ hubUrl, headers }, file.address)).url
        if (!isMine()) return
        const end = shareEnd(
          await kit.shareTemporary(
            { url, fileName: file.name, mimeType: mimeOf(file.name) },
            {
              signal: mine.stop.signal,
              onProgress: ({ receivedBytes, totalBytes }) => {
                if (isMine())
                  setShare({ ...start, receivedBytes, totalBytes: totalBytes ?? file.size })
              },
            },
          ),
        )
        if (!isMine()) return
        if (end.kind === 'tap') return setShare({ ...start, ready: true })
        over()
        if (end.kind === 'problem')
          tell({ ...problemOf('share', end.reason, null), onRetry: again })
      } catch (err: unknown) {
        if (!isMine()) return
        over()
        tell({ ...problemOfError('share', err), onRetry: again })
      }
    },
    [kit, hubUrl, headers, tell],
  )

  const cancel = useCallback((): void => {
    running.current?.stop.abort()
    running.current = null
    setShare(null)
  }, [])
  useEffect(() => cancel, [cancel])

  return useMemo(
    (): FileSharing => ({
      share,
      canShare: ({ name, size }) =>
        canOfferShare({
          available:
            kit.shareTemporary !== undefined &&
            kit.canShare?.({ fileName: name, mimeType: mimeOf(name) }) === true,
          browser: Platform.OS === 'web',
          size,
        }),
      send: (file) => {
        if (!isLargeDownload(file.size)) return void copy(file, false)
        void confirm({
          title: t('net.share.largeTitle', { size: formatSize(file.size) ?? '' }),
          message: t('net.share.largeMessage'),
          confirmLabel: t('net.file.share'),
        }).then((ok) => (ok ? copy(file, false) : undefined))
      },
      sendReady: () => {
        const file = running.current?.file
        if (file !== undefined) void copy(file, true)
      },
      cancel,
    }),
    [share, kit, copy, confirm, t, cancel],
  )
}
