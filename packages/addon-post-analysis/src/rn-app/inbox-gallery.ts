/**
 * inbox-gallery — one inbox entry's media as the kit's `MediaGallery` items (planning#1426), pure.
 * The entry names each file by `artifact:<id>`; whether the file is still on the hub is answered per id
 * (`useArtifactChecks`). Until an id answered the tile says "checking", never "gone"; a failed read is
 * "unverified". A `crop` keeps its `cropOf`.
 */
import type { GalleryItem, GalleryKind } from '@dominevo/viewer-kit'
import { fileThumbPath, type ActivityFile, type ArtifactChecks } from './artifact-files.js'
import type { InboxEntry, InboxMedia } from './inbox-schemas.js'

const ARTIFACT_PREFIX = 'artifact:'

/** The artifact id of a `artifact:<id>` reference; `null` for any other reference. */
export function artifactIdOf(ref: string): string | null {
  return ref.startsWith(ARTIFACT_PREFIX) && ref.length > ARTIFACT_PREFIX.length
    ? ref.slice(ARTIFACT_PREFIX.length)
    : null
}

/** The artifact ids an entry names, in its order, once each. */
export function mediaArtifactIds(entry: InboxEntry): readonly string[] {
  const ids: string[] = []
  for (const media of entry.media ?? []) {
    const id = artifactIdOf(media.ref)
    if (id !== null && !ids.includes(id)) ids.push(id)
  }
  return ids
}

export type InboxMissingReason = 'gone' | 'checking' | 'unverified'

/** What the screen supplies: the words, the formats and the hub addressing. */
export interface InboxGalleryFormat {
  readonly when: (ms: number) => string
  readonly size: (bytes: number) => string
  readonly source: string
  readonly resolve: (path: string) => {
    readonly url: string
    readonly headers?: Record<string, string>
  }
  readonly missingReason: (reason: InboxMissingReason) => string
}

function kindOf(media: InboxMedia, file: ActivityFile | undefined): GalleryKind {
  if (media.kind === 'crop') return 'crop'
  if (media.kind !== 'still') return media.kind
  if (file?.mediaType === 'gif') return 'gif'
  if (file?.mediaType === 'video') return 'clip'
  if (file?.mediaType === 'audio') return 'audio'
  return 'still'
}

function itemOf(
  media: InboxMedia,
  id: string,
  checks: ArtifactChecks,
  entry: InboxEntry,
  fmt: InboxGalleryFormat,
): GalleryItem {
  const check = checks.get(id)
  const found = check?.state === 'found' ? check.file : undefined
  const kind = kindOf(media, found)
  const base = {
    id,
    kind,
    source: fmt.source,
    ...(media.cropOf === undefined || kind !== 'crop' ? {} : { cropOf: media.cropOf }),
  }
  if (found === undefined) {
    const reason: InboxMissingReason =
      check === undefined ? 'checking' : check.state === 'absent' ? 'gone' : 'unverified'
    return { ...base, time: fmt.when(entry.at), missing: { reason: fmt.missingReason(reason) } }
  }
  const bytes = fmt.resolve(found.downloadPath)
  const thumbPath = fileThumbPath(found)
  const thumb = thumbPath === null ? undefined : fmt.resolve(thumbPath)
  return {
    ...base,
    time: fmt.when(found.capturedAt),
    size: fmt.size(found.sizeBytes),
    url: bytes.url,
    ...(thumb === undefined ? {} : { thumbUrl: thumb.url }),
    ...(bytes.headers === undefined ? {} : { headers: bytes.headers }),
  }
}

/** One item per named file; a reference this app cannot read is skipped. */
export function inboxGalleryItems(
  entry: InboxEntry,
  checks: ArtifactChecks,
  fmt: InboxGalleryFormat,
): readonly GalleryItem[] {
  const items: GalleryItem[] = []
  const seen = new Set<string>()
  for (const media of entry.media ?? []) {
    const id = artifactIdOf(media.ref)
    if (id === null || seen.has(id)) continue
    seen.add(id)
    items.push(itemOf(media, id, checks, entry, fmt))
  }
  return items
}

/** The file behind a gallery item, or `undefined` for a missing one. */
export function fileOfGalleryId(checks: ArtifactChecks, id: string): ActivityFile | undefined {
  const check = checks.get(id)
  return check?.state === 'found' ? check.file : undefined
}

/** `1.2 MB`, or whole KB below a megabyte. */
export function formatBytes(bytes: number): string {
  const mb = bytes / 1_048_576
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}
