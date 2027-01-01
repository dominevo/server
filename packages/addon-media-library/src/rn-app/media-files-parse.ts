/**
 * media-files-parse — reads the answers of the file and bin methods by hand: the plugin ships no
 * schema library, so only the TYPES of the contract are imported. A shape that cannot be read
 * throws, so a page never takes it for "nothing".
 */
import type {
  MediaBinEmpty,
  MediaBinList,
  MediaBinMove,
  MediaBinPreview,
  MediaBinRestore,
  MediaFileHistory,
  MediaFileOutcome,
  MediaFileRefusal,
  MediaFileState,
  MediaStopFetching,
  MediaTitleFile,
  MediaTitleFiles,
} from '@dominevo/types'

export type Read<T> = (value: unknown) => T
type Wire = Readonly<Record<string, unknown>>

const REFUSALS: Readonly<Record<MediaFileRefusal, true>> = {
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
}
const STATES: Readonly<Record<MediaFileState, true>> = {
  free: true,
  playing: true,
  converting: true,
  incoming: true,
}
const STOPS: Readonly<Record<MediaStopFetching, true>> = {
  possible: true,
  'not-needed': true,
  unavailable: true,
}

export function unreadable(): never {
  throw new Error('unreadable answer')
}
const isWire = (value: unknown): value is Wire =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
export const wire: Read<Wire> = (value) => (isWire(value) ? value : unreadable())
export const text: Read<string> = (value) => (typeof value === 'string' ? value : unreadable())
export const flag: Read<boolean> = (value) => (typeof value === 'boolean' ? value : unreadable())
export const whole: Read<number> = (value) =>
  typeof value === 'number' && Number.isInteger(value) ? value : unreadable()
export const count: Read<number> = (value) => (whole(value) >= 0 ? whole(value) : unreadable())

export const maybe =
  <T>(read: Read<T>): Read<T | null> =>
  (value) =>
    value === null ? null : read(value)
export const list =
  <T>(read: Read<T>): Read<T[]> =>
  (value) =>
    Array.isArray(value) ? value.map((row: unknown) => read(row)) : unreadable()
export const oneOf =
  <T extends string>(known: Readonly<Record<T, true>>): Read<T> =>
  (value) => {
    const held = (name: string): name is T => Object.hasOwn(known, name)
    const name = text(value)
    return held(name) ? name : unreadable()
  }

const kind = oneOf<'series' | 'movie'>({ series: true, movie: true })

const fileRow: Read<MediaTitleFile> = (value) => {
  const row = wire(value)
  return {
    id: text(row.id),
    name: text(row.name),
    bytes: count(row.bytes),
    quality: maybe(text)(row.quality),
    codec: maybe(text)(row.codec),
    container: maybe(text)(row.container),
    seasonNumber: maybe(whole)(row.seasonNumber),
    episodeNumbers: list(whole)(row.episodeNumbers),
    duplicate: flag(row.duplicate),
    state: oneOf(STATES)(row.state),
  }
}

const outcome: Read<MediaFileOutcome> = (value) => {
  const row = wire(value)
  return { id: text(row.id), name: text(row.name), refusal: maybe(oneOf(REFUSALS))(row.refusal) }
}

export const parseTitleFiles: Read<MediaTitleFiles> = (value) => {
  const row = wire(value)
  const extras = wire(row.extras)
  return {
    itemId: text(row.itemId),
    title: text(row.title),
    kind: kind(row.kind),
    followed: flag(row.followed),
    sharedManager: flag(row.sharedManager),
    folders: list((folder) => {
      const held = wire(folder)
      return { path: text(held.path), freeBytes: maybe(count)(held.freeBytes) }
    })(row.folders),
    totalBytes: count(row.totalBytes),
    fileCount: count(row.fileCount),
    seasons: list((season) => {
      const held = wire(season)
      return {
        seasonNumber: maybe(whole)(held.seasonNumber),
        bytes: count(held.bytes),
        files: list(fileRow)(held.files),
      }
    })(row.seasons),
    extras: { count: count(extras.count), bytes: count(extras.bytes) },
    keepDays: count(row.keepDays),
  }
}

export const parseBinPreview: Read<MediaBinPreview> = (value) => {
  const row = wire(value)
  return {
    files: list((entry) => ({
      ...fileRow(entry),
      extras: list((extra) => {
        const held = wire(extra)
        return { name: text(held.name), bytes: count(held.bytes) }
      })(wire(entry).extras),
    }))(row.files),
    totalBytes: count(row.totalBytes),
    followed: flag(row.followed),
    refetchedEpisodes: list((episode) => {
      const held = wire(episode)
      return { seasonNumber: whole(held.seasonNumber), episodeNumber: whole(held.episodeNumber) }
    })(row.refetchedEpisodes),
    refetchedMovie: flag(row.refetchedMovie),
    stopFetching: oneOf(STOPS)(row.stopFetching),
    sharedManager: flag(row.sharedManager),
    keepDays: count(row.keepDays),
  }
}

export const parseBinMove: Read<MediaBinMove> = (value) => {
  const row = wire(value)
  return {
    entryId: maybe(text)(row.entryId),
    moved: count(row.moved),
    movedBytes: count(row.movedBytes),
    results: list(outcome)(row.results),
    stoppedFetching: flag(row.stoppedFetching),
  }
}

export const parseBinList: Read<MediaBinList> = (value) => {
  const row = wire(value)
  return {
    keepDays: count(row.keepDays),
    totalBytes: count(row.totalBytes),
    entries: list((entry) => {
      const held = wire(entry)
      return {
        id: text(held.id),
        itemId: text(held.itemId),
        title: text(held.title),
        kind: kind(held.kind),
        files: count(held.files),
        bytes: count(held.bytes),
        binnedAt: maybe(whole)(held.binnedAt),
        daysLeft: maybe(count)(held.daysLeft),
        folder: oneOf<'configured' | 'not-configured'>({
          configured: true,
          'not-configured': true,
        })(held.folder),
      }
    })(row.entries),
  }
}

export const parseBinRestore: Read<MediaBinRestore> = (value) => {
  const row = wire(value)
  return { restored: count(row.restored), results: list(outcome)(row.results) }
}

export const parseBinEmpty: Read<MediaBinEmpty> = (value) => {
  const row = wire(value)
  return {
    removed: count(row.removed),
    removedBytes: count(row.removedBytes),
    failed: count(row.failed),
  }
}

export const parseFileHistory: Read<MediaFileHistory> = list((value) => {
  const row = wire(value)
  return {
    id: text(row.id),
    at: whole(row.at),
    userName: maybe(text)(row.userName),
    operation: oneOf<MediaFileHistory[number]['operation']>({
      bin: true,
      restore: true,
      empty: true,
      expire: true,
      move: true,
      'use-folder': true,
    })(row.operation),
    itemId: maybe(text)(row.itemId),
    title: maybe(text)(row.title),
    files: count(row.files),
    bytes: count(row.bytes),
    kept: count(row.kept),
  }
})
