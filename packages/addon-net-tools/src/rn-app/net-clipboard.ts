/**
 * net-clipboard — copy files on one host, paste them on another. The clipboard holds addresses, never bytes: the
 * paste is the hub's own host-to-host transfer (`netFiles.startTransfer`), so nothing passes through the phone.
 * A host's own folders are not a paste target here: the bar is offered on any OTHER host's Files.
 */
export type ClipOperation = 'copy' | 'move'

export interface ClipEntry {
  /** Share-relative path of the file or folder. */
  readonly path: string
  readonly name: string
}

export interface ClipSource {
  readonly hostId: string
  readonly hostLabel: string
  readonly shareId: string
}

export interface FileClip extends ClipSource {
  readonly operation: ClipOperation
  readonly entries: readonly ClipEntry[]
}

/** Adds an entry to the clipboard; another operation or another share starts a new one. */
export function addToClip(
  clip: FileClip | null,
  source: ClipSource,
  operation: ClipOperation,
  entry: ClipEntry,
): FileClip {
  const same =
    clip !== null &&
    clip.operation === operation &&
    clip.hostId === source.hostId &&
    clip.shareId === source.shareId
  const kept = same ? clip.entries.filter((e) => e.path !== entry.path) : []
  return { ...source, operation, entries: [...kept, entry] }
}

export type PasteBar =
  | { readonly kind: 'hidden' }
  | {
      readonly kind: 'ready'
      readonly count: number
      readonly hostLabel: string
      readonly operation: ClipOperation
    }

export function pasteBar(clip: FileClip | null, hereHostId: string): PasteBar {
  if (clip === null || clip.entries.length === 0 || clip.hostId === hereHostId)
    return { kind: 'hidden' }
  return {
    kind: 'ready',
    count: clip.entries.length,
    hostLabel: clip.hostLabel,
    operation: clip.operation,
  }
}

export interface PasteTarget {
  readonly hostId: string
  readonly shareId: string
  /** The folder on view; `''` is the share's start folder. */
  readonly dir: string
}

/** The folder another pane shows, as the target of a one-step copy or move. */
export interface PaneTarget extends PasteTarget {
  readonly hostLabel: string
}

/** The `startTransfer` body of a paste, or `null` when the target is the source host. */
export function pasteRequest(
  clip: FileClip,
  target: PasteTarget,
): {
  readonly operation: ClipOperation
  readonly sources: readonly { hostId: string; shareId: string; path: string }[]
  readonly destination: { hostId: string; shareId: string; path: string }
  readonly conflictPolicy: 'ask'
} | null {
  if (clip.hostId === target.hostId) return null
  return {
    operation: clip.operation,
    sources: clip.entries.map((e) => ({
      hostId: clip.hostId,
      shareId: clip.shareId,
      path: e.path,
    })),
    destination: { hostId: target.hostId, shareId: target.shareId, path: target.dir },
    conflictPolicy: 'ask',
  }
}
