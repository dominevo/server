/** media-folder-parse — the answers of the folder and move methods, read as `media-files-parse` reads. */
import type {
  MediaFolderRefusal,
  MediaMovePreview,
  MediaMoveReason,
  MediaMoveStart,
  MediaMoveStatus,
  MediaMoveTargets,
  MediaUseFolder,
  MediaUseFolderPreview,
} from '@dominevo/types'
import {
  count,
  flag,
  list,
  maybe,
  oneOf,
  type Read,
  text,
  whole,
  wire,
} from './media-files-parse.js'

const FOLDER_REFUSALS: Readonly<Record<MediaFolderRefusal, true>> = {
  'unknown-folder': true,
  'bad-name': true,
  'outside-library': true,
  'not-a-folder': true,
  unreadable: true,
  'managed-elsewhere': true,
  scanning: true,
  playing: true,
  converting: true,
  incoming: true,
  'nothing-found': true,
  'move-running': true,
  'nothing-to-move': true,
  'no-space': true,
  'space-unreadable': true,
  'library-absent': true,
  'files-refused': true,
}
const REASONS: Readonly<Record<MediaMoveReason, true>> = {
  playing: true,
  converting: true,
  incoming: true,
  scanning: true,
  changed: true,
  missing: true,
  unreadable: true,
  'not-a-file': true,
  'outside-library': true,
  'bin-unusable': true,
  'target-exists': true,
  'move-failed': true,
  'other-disk': true,
  'last-copy': true,
  moving: true,
  linked: true,
  'no-space': true,
  'space-unreadable': true,
  'copy-failed': true,
  'check-failed': true,
  'write-failed': true,
  stopped: true,
  interrupted: true,
  'some-kept': true,
  'library-absent': true,
  'original-not-removed': true,
  ended: true,
}

const refusal = maybe(oneOf(FOLDER_REFUSALS))
const reason = oneOf(REASONS)
const texts = list(text)
const fileRefusal: Read<MediaMovePreview['refused'][number]['refusal']> = (value) => {
  const held = reason(value)
  switch (held) {
    case 'no-space':
    case 'space-unreadable':
    case 'copy-failed':
    case 'check-failed':
    case 'write-failed':
    case 'stopped':
    case 'interrupted':
    case 'some-kept':
    case 'library-absent':
    case 'original-not-removed':
    case 'ended':
      throw new Error('unreadable answer')
    default:
      return held
  }
}

export const parseMoveTargets: Read<MediaMoveTargets> = (value) => {
  const row = wire(value)
  return {
    itemId: text(row.itemId),
    kind: oneOf<MediaMoveTargets['kind']>({ series: true, movie: true })(row.kind),
    from: texts(row.from),
    suggestedName: text(row.suggestedName),
    folders: list((entry) => {
      const held = wire(entry)
      return {
        id: text(held.id),
        path: text(held.path),
        freeBytes: maybe(count)(held.freeBytes),
        sameDisk: flag(held.sameDisk),
        current: flag(held.current),
        existing: texts(held.existing),
      }
    })(row.folders),
  }
}

export const parseUsePreview: Read<MediaUseFolderPreview> = (value) => {
  const row = wire(value)
  return {
    from: texts(row.from),
    to: maybe(text)(row.to),
    found: count(row.found),
    total: count(row.total),
    missing: list((entry) => {
      const held = wire(entry)
      return {
        seasonNumber: maybe(whole)(held.seasonNumber),
        episodeNumber: maybe(whole)(held.episodeNumber),
        name: text(held.name),
      }
    })(row.missing),
    historyLost: count(row.historyLost),
    refusal: refusal(row.refusal),
  }
}

export const parseUseFolder: Read<MediaUseFolder> = (value) => {
  const row = wire(value)
  return {
    changed: count(row.changed),
    found: count(row.found),
    total: count(row.total),
    historyLost: count(row.historyLost),
    refusal: refusal(row.refusal),
  }
}

export const parseMovePreview: Read<MediaMovePreview> = (value) => {
  const row = wire(value)
  return {
    from: texts(row.from),
    to: maybe(text)(row.to),
    videos: count(row.videos),
    otherFiles: count(row.otherFiles),
    totalBytes: count(row.totalBytes),
    copyBytes: count(row.copyBytes),
    sameDisk: flag(row.sameDisk),
    freeBytesAfter: maybe(count)(row.freeBytesAfter),
    sharedManager: flag(row.sharedManager),
    refused: list((entry) => {
      const held = wire(entry)
      return { name: text(held.name), refusal: fileRefusal(held.refusal) }
    })(row.refused),
    present: texts(row.present),
    emptyLibrary: flag(row.emptyLibrary),
    refusal: refusal(row.refusal),
  }
}

export const parseMoveStart: Read<MediaMoveStart> = (value) => {
  const row = wire(value)
  return { operationId: maybe(text)(row.operationId), refusal: refusal(row.refusal) }
}

/** `null`: there was never a move. */
export const parseMoveStatus: Read<MediaMoveStatus | null> = maybe((value) => {
  const row = wire(value)
  return {
    operationId: text(row.operationId),
    startedByYou: flag(row.startedByYou),
    itemId: text(row.itemId),
    title: text(row.title),
    state: oneOf<MediaMoveStatus['state']>({
      running: true,
      done: true,
      stopped: true,
      failed: true,
      interrupted: true,
    })(row.state),
    step: maybe(
      oneOf<NonNullable<MediaMoveStatus['step']>>({ copy: true, check: true, remove: true }),
    )(row.step),
    filesDone: count(row.filesDone),
    filesTotal: count(row.filesTotal),
    filesKept: count(row.filesKept),
    bytesDone: count(row.bytesDone),
    bytesTotal: count(row.bytesTotal),
    currentFile: maybe(text)(row.currentFile),
    secondsLeft: maybe(count)(row.secondsLeft),
    waitingForPlayback: flag(row.waitingForPlayback),
    canStop: flag(row.canStop),
    reason: maybe(reason)(row.reason),
    keptFiles: list((entry) => {
      const held = wire(entry)
      return { name: text(held.name), reason: reason(held.reason) }
    })(row.keptFiles),
  }
})
