/**
 * attachment-records — what a delivery recorded about each file it attached (planning#1289). The artefact
 * index answers only for files that still exist, so the send writes the KIND of every file (and which crop a
 * crop is) on the row: a file gone later, or one the hub could not store at all, still says what it was.
 */
import type { MediaFileKind, NcHistoryAttachment } from '@dominevo/types'

export interface NcShippedFile {
  readonly mediaType: 'image' | 'gif' | 'video' | 'audio'
  /** The artefact index id; absent when the file shipped as bytes only. */
  readonly artifactId?: string
  /** The stored row a still was rendered from. */
  readonly sourceKind?: MediaFileKind
}

const CROP_SOURCES: readonly MediaFileKind[] = ['crop', 'faceCrop', 'plateCrop']

function cropOf(sourceKind: MediaFileKind, className: string): NcHistoryAttachment['cropOf'] {
  if (sourceKind === 'faceCrop') return 'face'
  if (sourceKind === 'crop' && className === 'person') return 'person'
  return undefined
}

/** The part of an attachment the record needs. */
export function shippedFile(att: {
  readonly mediaType: NcShippedFile['mediaType']
  readonly sourceMedia?: { readonly kind: MediaFileKind }
}): NcShippedFile {
  return {
    mediaType: att.mediaType,
    ...(att.sourceMedia === undefined ? {} : { sourceKind: att.sourceMedia.kind }),
  }
}

export function attachmentRecords(
  files: readonly NcShippedFile[],
  className: string,
): readonly NcHistoryAttachment[] {
  return files.map((f): NcHistoryAttachment => {
    const id = f.artifactId === undefined ? {} : { artifactId: f.artifactId }
    if (f.mediaType === 'gif') return { kind: 'gif', ...id }
    if (f.mediaType === 'video') return { kind: 'clip', ...id }
    if (f.mediaType === 'audio') return { kind: 'audio', ...id }
    if (f.sourceKind !== undefined && CROP_SOURCES.includes(f.sourceKind)) {
      const of = cropOf(f.sourceKind, className)
      return { kind: 'crop', ...(of === undefined ? {} : { cropOf: of }), ...id }
    }
    return { kind: 'still', ...id }
  })
}
