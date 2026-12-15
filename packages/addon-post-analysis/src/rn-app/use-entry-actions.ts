/**
 * use-entry-actions — what the entry detail can DO to its files, shared by the sheet (a phone) and the pane
 * (a wide screen): open one in the viewer, download it, delete it. An administrator may try to delete any
 * file; anyone else only the files of their own deliveries (the hub refuses the rest, and the refusal is
 * said). The viewer is one state, so the two surfaces never stack two modals.
 */
import { useState } from 'react'
import { useAuthHeaders, useCapClient, useConfirm, useHubUrl, useMediaDownload, useNotice } from '@dominevo/viewer-kit'
import { z } from 'zod'
import { callNcAction } from './nc-api.js'
import { errorText } from './nc-model.js'
import type { ActivityFile, ActivityItem } from './activity-model.js'
import { useNcT } from './use-nc-t.js'

const DeleteAnswerSchema = z.object({ deleted: z.boolean(), removedIds: z.array(z.string()) })
const ExportLinkSchema = z.object({ url: z.string().min(1) })

export type Viewing = { readonly kind: 'file'; readonly file: ActivityFile } | { readonly kind: 'export' }

export interface EntryActions {
  readonly viewing: Viewing | null
  readonly setViewing: (next: Viewing | null) => void
  readonly exportUrl: string | null
  readonly canDelete: boolean
  readonly openExport: () => Promise<void>
  readonly deliver: (url: string, fileName: string, mime: string) => Promise<void>
  readonly removeFile: (file: ActivityFile) => Promise<void>
  readonly removeExport: () => Promise<void>
}

export function useEntryActions(
  item: ActivityItem,
  isAdmin: boolean,
  onChanged: () => void,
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

  const canDelete = (isAdmin || (item.type === 'delivery' && !item.fileOnly)) && viewing?.kind === 'file'

  const finish = (): void => {
    setViewing(null)
    onChanged()
    onDone()
  }

  return {
    viewing,
    setViewing,
    exportUrl,
    canDelete,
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
      const done = await download({ url, fileName, mime, ...(headers === undefined ? {} : { headers }) })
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
      try {
        const answer = await callNcAction(client, 'nc.deleteArtifact', { artifactId: file.id }, DeleteAnswerSchema)
        if (!answer.deleted) {
          notice({ title: t('app.activity.deleteRefused') })
          return
        }
        finish()
      } catch (err) {
        notice({ title: t('app.activity.deleteFailed'), message: errorText(err) })
      }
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
        finish()
      } catch (err) {
        notice({ title: t('app.activity.deleteFailed'), message: errorText(err) })
      }
    },
  }
}
