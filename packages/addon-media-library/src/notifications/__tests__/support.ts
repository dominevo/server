import { makeInMemoryRecords, type NotificationTargetsRead } from '@dominevo/types'
import type { FollowedSubject } from '../../follow-service.js'
import type { ItemRow } from '../../rows.js'
import type { AppearedFile } from '../../scanner.js'
import type { MediaPerson } from '../people.js'
import { readyRecordKinds } from '../record-kinds.js'
import { releaseRecordKinds } from '../releases/record-kinds.js'

export const SERIES_ID = 'folder:s:nord'
export const MOVIE_ID = 'folder:m:faro'
export const SERIES_KEY = 'series:10'
export const MOVIE_KEY = 'movie:20'

export async function recordsWorld(): Promise<ReturnType<typeof makeInMemoryRecords>> {
  const world = makeInMemoryRecords('media-library')
  await world.records.declare({ ...readyRecordKinds, ...releaseRecordKinds })
  return world
}

export function itemRow(
  fields: Partial<ItemRow> & Pick<ItemRow, 'id' | 'kind' | 'title'>,
): ItemRow {
  return {
    parentId: null,
    sortTitle: fields.title,
    titleFold: fields.title,
    year: null,
    seasonNumber: null,
    episodeNumber: null,
    overview: null,
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    posterSource: null,
    fanartSource: null,
    sourceId: 'folder',
    filePath: `/media/${fields.id}.mkv`,
    topLevel: true,
    addedAt: 1,
    seenAt: 1,
    ...fields,
  }
}

export function episodeId(season: number, episode: number): string {
  return `folder:e:${String(season)}x${String(episode)}`
}

export function episodeRow(season: number, episode: number, title: string): ItemRow {
  return itemRow({
    id: episodeId(season, episode),
    kind: 'episode',
    title,
    parentId: SERIES_ID,
    seasonNumber: season,
    episodeNumber: episode,
    topLevel: false,
  })
}

export function appeared(row: ItemRow, heldBefore = false): AppearedFile {
  const { id, kind, parentId, title, year, seasonNumber, episodeNumber, tmdbId } = row
  return { id, kind, parentId, title, year, seasonNumber, episodeNumber, tmdbId, heldBefore }
}

export const SERIES_SUBJECT: FollowedSubject = {
  followed: true,
  kind: 'series',
  itemId: SERIES_ID,
  tmdbId: 10,
  title: 'Costa Nord',
  year: 2025,
}

export const MOVIE_SUBJECT: FollowedSubject = {
  followed: true,
  kind: 'movie',
  itemId: MOVIE_ID,
  tmdbId: 20,
  title: 'Il faro',
  year: 2026,
}

export function person(id: string, over: Partial<MediaPerson> = {}): MediaPerson {
  return { id, isAdmin: false, access: 'allowed', ...over }
}

export function targetsRead(
  owners: Readonly<Record<string, string | null>>,
  over: Partial<NotificationTargetsRead> = {},
): NotificationTargetsRead {
  return {
    targets: Object.entries(owners).map(([id, owner]) => ({
      id,
      name: id,
      kind: 'app',
      addonId: 'notifier',
      enabled: true,
      ...(owner !== null ? { ownerUserId: owner } : {}),
    })),
    unreadable: [],
    ...over,
  }
}
