/**
 * inbox-gallery — one inbox entry's media as the kit's `MediaGallery` items (planning#1426), pure.
 * The entry names each file by `artifact:<id>`; whether the file is still on the hub is answered per id
 * (`useArtifactChecks`). Until an id answered the tile says "checking", never "gone"; a failed read is
 * "unverified". A `crop` keeps its `cropOf`. A file the hub is still making is no item yet: the gallery knows a file that
 * is there and one that was removed, so it is drawn next to it (`MakingFiles`).
 */
import type { GalleryItem, GalleryKind, GalleryLoad } from '@dominevo/viewer-kit'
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

/**
 * One item per named file; a reference this app cannot read is skipped, a file still being made is left out. One that came
 * while the person was looking goes after the others: the gallery opens on the first still, and must not move to it.
 */
export function inboxGalleryItems(
  entry: InboxEntry,
  checks: ArtifactChecks,
  fmt: InboxGalleryFormat,
): readonly GalleryItem[] {
  const items: GalleryItem[] = []
  const late: GalleryItem[] = []
  const seen = new Set<string>()
  for (const media of entry.media ?? []) {
    const id = artifactIdOf(media.ref)
    if (id === null || seen.has(id)) continue
    seen.add(id)
    const check = checks.get(id)
    if (check?.state === 'making') continue
    const arrived = check?.state === 'found' && check.late === true
    ;(arrived ? late : items).push(itemOf(media, id, checks, entry, fmt))
  }
  return [...items, ...late]
}

/**
 * Whether the gallery can be drawn. It opens on the first still by itself, so with no other still it waits for one that is being
 * made: drawn before, it would open on another file and leave it when the still comes.
 */
export function galleryLoadOf(
  items: readonly GalleryItem[],
  making: readonly { readonly kind: InboxMedia['kind'] }[],
): GalleryLoad {
  if (making.length === 0) return 'ready'
  const awaitsStill =
    making.some((file) => file.kind === 'still') && !items.some((item) => item.kind === 'still')
  return items.length === 0 || awaitsStill ? 'loading' : 'ready'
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
