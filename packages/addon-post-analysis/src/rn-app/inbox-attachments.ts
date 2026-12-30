/**
 * inbox-attachments — the files of one notification as the open card offers them (planning#1600): one name per file,
 * two of one name told apart by a number, which one is shown first, and the ONE size the card gives them all. Pure:
 * whether a file is still on the hub is asked where it is drawn.
 */
import type { InboxEntry, InboxMedia } from './inbox-schemas.js'
import type { ArtifactChecks } from './artifact-files.js'
import { artifactIdOf } from './inbox-gallery.js'

export interface InboxAttachment {
  /** The artifact id. */
  readonly id: string
  readonly kind: InboxMedia['kind']
  readonly labelKey: string
  /** The number among the files of the same name; `null` when it is the only one. */
  readonly nth: number | null
}

export const ATTACHMENT_ICONS: Readonly<Record<InboxMedia['kind'], string>> = {
  still: 'image',
  crop: 'crop',
  gif: 'film',
  clip: 'video',
  audio: 'volume-2',
}

const labelKeyOf = (media: InboxMedia): string =>
  `app.inbox.media.${media.kind === 'crop' ? (media.cropOf ?? 'crop') : media.kind}`

/** The files an entry names, in its order, once each; the thumbnail stands for an entry that lists none. */
export function attachmentsOf(
  entry: Pick<InboxEntry, 'media' | 'thumbnail'>,
): readonly InboxAttachment[] {
  const listed: readonly InboxMedia[] = entry.media ?? []
  const media: readonly InboxMedia[] =
    listed.length > 0 || entry.thumbnail === undefined
      ? listed
      : [{ kind: 'still', ref: entry.thumbnail }]
  const files = new Map<string, Omit<InboxAttachment, 'nth'>>()
  for (const m of media) {
    const id = artifactIdOf(m.ref)
    if (id !== null && !files.has(id)) files.set(id, { id, kind: m.kind, labelKey: labelKeyOf(m) })
  }
  const all = [...files.values()]
  return all.map((file, at) => {
    const same = all.filter((other) => other.labelKey === file.labelKey)
    return {
      ...file,
      nth:
        same.length === 1
          ? null
          : all.slice(0, at + 1).filter((other) => other.labelKey === file.labelKey).length,
    }
  })
}

/** A file's name, with its number when there are more of that name. */
export function attachmentName(a: InboxAttachment, t: (key: string) => string): string {
  return a.nth === null ? t(a.labelKey) : `${t(a.labelKey)} ${a.nth}`
}

/** The files of an entry the hub is still making. */
export function makingAttachments(
  entry: Pick<InboxEntry, 'media' | 'thumbnail'>,
  checks: ArtifactChecks,
): readonly InboxAttachment[] {
  return attachmentsOf(entry).filter((a) => checks.get(a.id)?.state === 'making')
}

/** The file shown: the one the person picked while it exists, else the first photo, else the first file. */
export function chosenAttachment(
  attachments: readonly InboxAttachment[],
  picked: string | undefined,
): InboxAttachment | null {
  return (
    attachments.find((a) => a.id === picked) ??
    attachments.find((a) => a.kind === 'still') ??
    attachments[0] ??
    null
  )
}

/** The box a card keeps for its files, known before any of them loads and the same for all of them. */
export function stageOf(attachments: readonly InboxAttachment[]): 'picture' | 'sound' {
  return attachments.every((a) => a.kind === 'audio') ? 'sound' : 'picture'
}
