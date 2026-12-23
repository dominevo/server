/**
 * exports-api — the reads and the writes of the "Exports and files" page (planning#1426). The two halves are
 * asked together (`readExportRows`): a failed half is named while the other still shows, both failing is a
 * failed page. Writes: delete an export, delete a file (each after a confirmation, by the page), and the link
 * of a ready export.
 */
import { z } from 'zod'
import { useCapClient } from '@dominevo/viewer-kit'
import { callNcAction, useNcRead, type NcData } from './nc-api.js'
import {
  EXPORT_FILES_PAGE,
  EXPORT_FILE_KINDS,
  readExportRows,
  type ExportsRead,
} from './exports-model.js'

const DeleteFileAnswerSchema = z.object({ deleted: z.boolean(), removedIds: z.array(z.string()) })
const ExportLinkSchema = z.object({ url: z.string().min(1) })

export function useExportsRead(): NcData<ExportsRead> {
  const client = useCapClient()
  return useNcRead('exports-and-files', () => {
    const nowMs = Date.now()
    return readExportRows({
      listExports: () => client.query('recordingExport', 'listExports', {}),
      listFiles: (offset) =>
        callNcAction(
          client,
          'nc.listArtifacts',
          { kinds: EXPORT_FILE_KINDS, fromMs: 0, toMs: nowMs, limit: EXPORT_FILES_PAGE, offset },
          z.unknown(),
        ),
    })
  })
}

export interface ExportsWrites {
  /** The hub-relative link of a ready export's video. */
  readonly linkOf: (exportId: string) => Promise<string>
  readonly deleteExport: (exportId: string) => Promise<void>
  /** `false`: the hub refused (not theirs, or gone already). */
  readonly deleteFile: (artifactId: string) => Promise<boolean>
}

export function useExportsWrites(): ExportsWrites {
  const client = useCapClient()
  return {
    linkOf: async (exportId) =>
      ExportLinkSchema.parse(await client.query('recordingExport', 'getDownloadUrl', { exportId }))
        .url,
    deleteExport: async (exportId) => {
      await client.mutate('recordingExport', 'deleteExport', { exportId })
    },
    deleteFile: async (artifactId) =>
      (await callNcAction(client, 'nc.deleteArtifact', { artifactId }, DeleteFileAnswerSchema))
        .deleted,
  }
}
