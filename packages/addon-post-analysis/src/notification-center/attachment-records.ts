/**
 * attachment-records — what a delivery recorded about each file it attached (planning#1289). The artefact
 * index answers only for files that still exist, so the send writes the KIND of every file on the row: a
 * file gone later, or one the hub could not store at all, still says what it was.
 */
import type { NcHistoryAttachment, NcHistoryAttachmentKind } from '@dominevo/types'

export interface NcShippedFile {
  readonly mediaType: 'image' | 'gif' | 'video' | 'audio'
  /** The artefact index id; absent when the file shipped as bytes only. */
  readonly artifactId?: string
}

const RECORD_KIND: Readonly<Record<NcShippedFile['mediaType'], NcHistoryAttachmentKind>> = {
  image: 'still',
  gif: 'gif',
  video: 'clip',
  audio: 'audio',
}

export function attachmentRecords(files: readonly NcShippedFile[]): readonly NcHistoryAttachment[] {
  return files.map(
    (f): NcHistoryAttachment => ({
      kind: RECORD_KIND[f.mediaType],
      ...(f.artifactId === undefined ? {} : { artifactId: f.artifactId }),
    }),
  )
}
