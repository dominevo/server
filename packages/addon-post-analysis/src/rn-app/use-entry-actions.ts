/**
 * use-entry-actions — what the entry detail can DO, shared by the sheet (a phone) and the pane (a wide
 * screen): save a file, delete one, open a recording export. An administrator may try to delete any file;
 * anyone else only the files of their own deliveries (the hub refuses the rest, and the refusal is said).
 * The export viewer is one state, so the two surfaces never stack two modals. A file is opened, shared and
 * paged through by the gallery (`ActivityGallery`), never here.
 */
import { useState } from 'react'
import {
  useAuthHeaders,
  useCapClient,
  useConfirm,
  useHubUrl,
  useMediaDownload,
  useNotice,
} from '@dominevo/viewer-kit'
import { z } from 'zod'
import { callNcAction } from './nc-api.js'
import { errorText } from './nc-model.js'
import type { ActivityFile, ActivityItem } from './activity-model.js'
import { useNcT } from './use-nc-t.js'

const DeleteAnswerSchema = z.object({ deleted: z.boolean(), removedIds: z.array(z.string()) })
const ExportLinkSchema = z.object({ url: z.string().min(1) })

export type Viewing = { readonly kind: 'export' }

export interface EntryCallbacks {
  /** A file was deleted or the files were read again: the timeline reads again. */
  readonly onChanged: () => void
  /** A file was deleted: only its confirmation is dropped. */
  readonly onFileRemoved: (id: string) => void
  /** Asks again the files whose confirmation failed. */
  readonly onRecheck: () => void
}

export interface EntryActions {
  readonly viewing: Viewing | null
  readonly setViewing: (next: Viewing | null) => void
  readonly exportUrl: string | null
  /** The files were read again, or one was removed: the timeline reads again. */
  readonly refresh: () => void
  /** Asks again the files that could not be checked. */
  readonly recheck: () => void
  readonly openExport: () => Promise<void>
  readonly deliver: (url: string, fileName: string, mime: string) => Promise<void>
  readonly removeFile: (file: ActivityFile) => Promise<void>
  readonly removeExport: () => Promise<void>
}

export function useEntryActions(
  item: ActivityItem,
  { onChanged, onFileRemoved, onRecheck }: EntryCallbacks,
  onDone: () => void,
): EntryActions {
  const t = useNcT()
  const client = useCapClient()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const download = useMediaDownload()
  const confirm = useConfirm()
  const notice = useNotice()
  const [viewing, setViewing] = useState<Viewing | null>(null)
  const [exportUrl, setExportUrl] = useState<string | null>(null)
  const exportRecord = item.export

  /** An export is gone with its card: close. A file leaves its entry open, now showing that file as removed. */
  const finishExport = (): void => {
    setViewing(null)
    onChanged()
    onDone()
  }

  return {
    viewing,
    setViewing,
    exportUrl,
    refresh: onChanged,
    recheck: onRecheck,
    openExport: async () => {
      if (exportRecord === undefined) return
      try {
        const link = ExportLinkSchema.parse(
          await client.query('recordingExport', 'getDownloadUrl', { exportId: exportRecord.id }),
        )
        setExportUrl(hubUrl(link.url))
        setViewing({ kind: 'export' })
      } catch {
        notice({ title: t('app.activity.exportLink') })
      }
    },
    deliver: async (url, fileName, mime) => {
      const headers = authHeaders(url)
      const done = await download({
        url,
        fileName,
        mime,
        ...(headers === undefined ? {} : { headers }),
      })
      if (!done) notice({ title: t('app.activity.downloadFailed') })
    },
    removeFile: async (file) => {
      const ok = await confirm({
        title: t('app.activity.deleteFileTitle'),
        message: t('app.activity.deleteFileMessage'),
        confirmLabel: t('app.activity.delete'),
        destructive: true,
      })
      if (!ok) return
      // A failure is thrown: the gallery says it could not delete and keeps the file in place.
      const answer = await callNcAction(
        client,
        'nc.deleteArtifact',
        { artifactId: file.id },
        DeleteAnswerSchema,
      )
      if (!answer.deleted) {
        notice({ title: t('app.activity.deleteRefused') })
        return
      }
      onFileRemoved(file.id)
      onChanged()
      // A file nobody delivered is its own card: it goes with the file.
      if (item.fileOnly) onDone()
    },
    removeExport: async () => {
      if (exportRecord === undefined) return
      const ok = await confirm({
        title: t('app.activity.deleteExportTitle'),
        message: t('app.activity.deleteExportMessage'),
        confirmLabel: t('app.activity.delete'),
        destructive: true,
      })
      if (!ok) return
      try {
        await client.mutate('recordingExport', 'deleteExport', { exportId: exportRecord.id })
        finishExport()
      } catch (err) {
        notice({ title: t('app.activity.deleteFailed'), message: errorText(err) })
      }
    },
  }
}
