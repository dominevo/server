/**
 * gallery-model — one notification's attachments as the kit's `MediaGallery` items (planning#1289), pure.
 * Every file the delivery attached is an item: a file in the library with its bytes, a file that is not
 * there with its kind and why (`missing`). A past notification has no live tile. An entry whose files were
 * not read (pending, failed) shows no items at all: the gallery's own `load` says so, so an unanswered read
 * never looks like "no attachments" and a failed one never looks like files that never existed.
 */
import type { GalleryItem, GalleryKind, GalleryLoad } from '@dominevo/viewer-kit'
import {
  fileThumbPath,
  type ActivityAttachment,
  type ActivityFile,
  type ActivityItem,
  type ActivityMissingFile,
} from './activity-model.js'

/** What the model needs from the screen: the words, the formats and the hub addressing. */
export interface GalleryFormat {
  readonly when: (ms: number) => string
  readonly size: (bytes: number) => string
  /** The camera, or the bucket a post belongs to. */
  readonly source: string
  /** A hub-relative path to an absolute URL and the credential for it. */
  readonly resolve: (path: string) => {
    readonly url: string
    readonly headers?: Record<string, string>
  }
  /** Said under a file the delivery attached and that cannot be shown. */
  readonly missingReason: (reason: ActivityMissingFile['reason']) => string
  /** The label of a missing file whose kind was never recorded. */
  readonly unknownLabel: string
}

export function galleryLoad(item: ActivityItem): GalleryLoad {
  return item.filesLoad
}

function kindOfFile(file: ActivityFile, recorded: ActivityAttachment | undefined): GalleryKind {
  if (recorded?.kind === 'crop') return 'crop'
  if (file.mediaType === 'gif') return 'gif'
  if (file.mediaType === 'video') return 'clip'
  if (file.mediaType === 'audio') return 'audio'
  return 'still'
}

function presentItem(
  file: ActivityFile,
  recorded: ActivityAttachment | undefined,
  fmt: GalleryFormat,
): GalleryItem {
  const kind = kindOfFile(file, recorded)
  const bytes = fmt.resolve(file.downloadPath)
  const thumbPath = fileThumbPath(file)
  const thumb = thumbPath === null ? undefined : fmt.resolve(thumbPath)
  return {
    id: file.id,
    kind,
    time: fmt.when(file.capturedAt),
    size: fmt.size(file.sizeBytes),
    source: fmt.source,
    ...(kind === 'crop' && recorded?.cropOf !== undefined ? { cropOf: recorded.cropOf } : {}),
    url: bytes.url,
    ...(thumb === undefined ? {} : { thumbUrl: thumb.url }),
    ...(bytes.headers === undefined ? {} : { headers: bytes.headers }),
  }
}

function missingItem(
  gone: ActivityMissingFile,
  index: number,
  item: ActivityItem,
  fmt: GalleryFormat,
): GalleryItem {
  return {
    id: `missing:${index}`,
    kind: gone.kind ?? 'still',
    ...(gone.kind === undefined ? { label: fmt.unknownLabel } : {}),
    ...(gone.cropOf === undefined ? {} : { cropOf: gone.cropOf }),
    time: fmt.when(item.atMs),
    source: fmt.source,
    missing: { reason: fmt.missingReason(gone.reason) },
  }
}

/** The items the gallery shows (a clip's poster is shown through the clip, never as a still of its own), in the delivery's order (the kit orders them for display). Empty unless the files were read. */
export function galleryItems(item: ActivityItem, fmt: GalleryFormat): readonly GalleryItem[] {
  if (item.filesLoad !== 'ready') return []
  const recordedById = new Map<string, ActivityAttachment>()
  for (const a of item.entry?.attachments ?? []) {
    if (a.artifactId !== undefined) recordedById.set(a.artifactId, a)
  }
  return [
    ...item.files.map((f) => presentItem(f, recordedById.get(f.id), fmt)),
    ...item.missingFiles.map((m, i) => missingItem(m, i, item, fmt)),
  ]
}

/** Whether the person may delete a file of this entry (the hub still refuses a file that is not theirs). */
export function canDeleteFiles(item: ActivityItem, isAdmin: boolean): boolean {
  return isAdmin || (item.type === 'delivery' && !item.fileOnly)
}

/** The file behind a gallery item, or `undefined` for a missing one. */
export function fileOfGalleryItem(item: ActivityItem, galleryId: string): ActivityFile | undefined {
  return item.attached.find((f) => f.id === galleryId)
}

/** `1.2 MB`, or whole KB below a megabyte. */
export function formatBytes(bytes: number): string {
  const mb = bytes / 1_048_576
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}
