/**
 * The file and bin methods of `media-library`. Every one of them is for an administrator who signed
 * in themselves: a regular person, a token and a phone's own credential are refused.
 */
import type { CapCaller, IMediaLibraryProvider } from '@dominevo/types'
import type { DominevoUserRef } from '../plex-users.js'
import type { ItemRow } from '../rows.js'
import { BinContext, type BinDeps } from './context.js'
import { type FollowsOfTitle, followOf, refetchedOf, type TitleFollows } from './follows.js'
import { moveToBin, type Selection, selectionOf, stateDeps, stopFetchingOf } from './move.js'
import { daysLeftOf, expireBin, purgeEntry } from './purge.js'
import { recoverBin, restoreEntry } from './restore.js'
import { companionsWith, freeBytesOf, readTitle, type Title } from './title.js'

export type MediaFiles = Pick<
  IMediaLibraryProvider,
  | 'getTitleFiles'
  | 'previewFileBin'
  | 'binFiles'
  | 'listBin'
  | 'restoreBinEntry'
  | 'emptyBin'
  | 'setBinKeepDays'
  | 'listFileHistory'
>

export type FilesErrorCode =
  | 'forbidden'
  | 'unknown-item'
  | 'not-a-film-or-series'
  | 'unknown-entry'
  | 'stop-fetching-unavailable'

export class FilesError extends Error {
  constructor(
    readonly code: FilesErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'FilesError'
  }
}

export interface MediaFilesDeps extends BinDeps {
  /** The item `userId` may see. */
  readonly item: (userId: string, itemId: string) => Promise<ItemRow | undefined>
  readonly follows: TitleFollows
  readonly users: () => Promise<readonly DominevoUserRef[]>
  readonly setKeepDays: (days: number) => Promise<void>
}

/** The administrator in person, or a refusal. */
export function personAdmin(caller: CapCaller | undefined): CapCaller {
  if (
    caller === undefined ||
    !caller.isAdmin ||
    caller.interactive !== true ||
    caller.deviceBinding !== undefined ||
    caller.shareView === true
  ) {
    throw new FilesError('forbidden', 'only an administrator who signed in may manage files')
  }
  return caller
}

export interface MediaFileService {
  readonly provider: MediaFiles
  /** To call once at start-up, before a scan. */
  readonly recover: () => Promise<void>
  readonly expire: () => Promise<void>
}

const DEFAULT_HISTORY = 50

export function createMediaFiles(deps: MediaFilesDeps): MediaFileService {
  const ctx = new BinContext(deps)
  const { logger } = deps

  const titleOf = async (userId: string, itemId: string): Promise<Title> => {
    const item = await deps.item(userId, itemId)
    if (item === undefined) throw new FilesError('unknown-item', itemId)
    if (item.kind !== 'series' && item.kind !== 'movie') {
      throw new FilesError('not-a-film-or-series', itemId)
    }
    return readTitle(stateDeps(ctx), item)
  }

  const planFor = async (title: Title, selection: Selection) => {
    const follow: FollowsOfTitle = await followOf(deps.follows, title)
    const followed = follow !== null
    return {
      follow,
      followed,
      stopFetching: stopFetchingOf(title.kind, followed, selection.whole),
    }
  }

  const provider: MediaFiles = {
    getTitleFiles: async ({ itemId, caller }) => {
      const title = await titleOf(personAdmin(caller).userId, itemId)
      const follow = await followOf(deps.follows, title)
      const bySeason = new Map<number | null, Title['videos'][number]['file'][]>()
      for (const { file } of title.videos) {
        bySeason.set(file.seasonNumber, [...(bySeason.get(file.seasonNumber) ?? []), file])
      }
      return {
        itemId,
        title: title.item.title,
        kind: title.kind,
        followed: follow !== null,
        sharedManager: title.sharedManager,
        folders: await Promise.all(
          title.folders.map(async (path) => ({ path, freeBytes: await freeBytesOf(path) })),
        ),
        totalBytes:
          sum(title.videos.map((video) => video.file.bytes)) +
          sum(title.companions.map((entry) => entry.sizeBytes)),
        fileCount: title.videos.length,
        seasons: [...bySeason]
          .toSorted(([a], [b]) => (a ?? 0) - (b ?? 0))
          .map(([seasonNumber, files]) => ({
            seasonNumber,
            bytes: sum(files.map((file) => file.bytes)),
            files: files.toSorted(
              (a, b) =>
                (a.episodeNumbers[0] ?? 0) - (b.episodeNumbers[0] ?? 0) ||
                a.name.localeCompare(b.name),
            ),
          })),
        extras: {
          count: title.companions.length,
          bytes: sum(title.companions.map((entry) => entry.sizeBytes)),
        },
        keepDays: await deps.keepDays(),
      }
    },

    previewFileBin: async ({ itemId, fileIds, caller }) => {
      const title = await titleOf(personAdmin(caller).userId, itemId)
      const selection = selectionOf(title, fileIds)
      const plan = await planFor(title, selection)
      const chosen = new Set(selection.videos.map((video) => video.path))
      const companions = companionsWith(title, chosen)
      const listed = new Set<string>()
      const files = selection.videos.map((video) => {
        const extras = companions.filter(
          (entry) => !listed.has(entry.path) && entry.videos.includes(video.path),
        )
        for (const entry of extras) listed.add(entry.path)
        return {
          ...video.file,
          extras: extras.map((entry) => ({ name: entry.name, bytes: entry.sizeBytes })),
        }
      })
      const refetched = await refetchedOf(deps.follows, plan.follow, title, selection, deps.now())
      return {
        files,
        totalBytes:
          sum(selection.videos.map((video) => video.file.bytes)) +
          sum(companions.map((entry) => entry.sizeBytes)),
        followed: plan.followed,
        refetchedEpisodes: [...refetched.episodes],
        refetchedMovie: refetched.movie,
        stopFetching: plan.stopFetching,
        sharedManager: title.sharedManager,
        keepDays: await deps.keepDays(),
      }
    },

    binFiles: ({ itemId, fileIds, stopFetching, caller }) =>
      ctx.locked(async () => {
        const { userId } = personAdmin(caller)
        const title = await titleOf(userId, itemId)
        const selection = selectionOf(title, fileIds)
        const plan = await planFor(title, selection)
        if (stopFetching && plan.stopFetching === 'unavailable') {
          throw new FilesError(
            'stop-fetching-unavailable',
            'single episodes of a followed series cannot be dropped',
          )
        }
        const result = await moveToBin(ctx, userId, title, selection)
        const stopped = stopFetching && plan.follow !== null && result.all
        if (stopped && plan.follow !== null) await deps.follows.unfollow(plan.follow.id)
        const refused = result.results.length - result.moved
        logger.info('files moved to the bin', {
          tags: { itemId },
          meta: {
            moved: result.moved,
            bytes: result.movedBytes,
            refused,
            stoppedFetching: stopped,
            reasons: [...new Set(result.results.flatMap((r) => r.refusal ?? []))],
          },
        })
        await deps.audit.record({
          action: 'files-bin',
          actorUserId: userId,
          subject: { kind: 'item', id: itemId },
          outcome: result.moved > 0 ? 'ok' : 'skipped',
          detail: { files: result.moved, bytes: result.movedBytes, refused },
        })
        if (result.moved > 0) {
          await ctx.history.record({
            operation: 'bin',
            userId,
            itemId,
            title: title.item.title,
            files: result.moved,
            bytes: result.movedBytes,
          })
          deps.rescan()
        }
        return {
          entryId: result.entryId,
          moved: result.moved,
          movedBytes: result.movedBytes,
          results: [...result.results],
          stoppedFetching: stopped,
        }
      }),

    listBin: async ({ caller }) => {
      personAdmin(caller)
      const keepDays = await deps.keepDays()
      const files = (await ctx.records.files()).filter((file) => file.state === 'binned')
      const entries = (await ctx.records.entries())
        .map((entry) => {
          const held = files.filter((file) => file.entryId === entry.id)
          return {
            id: entry.id,
            itemId: entry.itemId,
            title: entry.title,
            kind: entry.kind,
            files: held.length,
            bytes: sum(held.map((file) => file.sizeBytes)),
            binnedAt: entry.binnedAt,
            daysLeft: daysLeftOf(entry.binnedAt, deps.now(), keepDays),
          }
        })
        .filter((entry) => entry.files > 0)
        .toSorted((a, b) => (b.binnedAt ?? 0) - (a.binnedAt ?? 0))
      return { keepDays, totalBytes: sum(entries.map((entry) => entry.bytes)), entries }
    },

    restoreBinEntry: ({ entryId, caller }) =>
      ctx.locked(async () => {
        const { userId } = personAdmin(caller)
        const entry = await ctx.records.entry(entryId)
        if (entry === undefined) throw new FilesError('unknown-entry', entryId)
        const result = await restoreEntry(ctx, entry)
        const refused = result.results.length - result.restored
        logger.info('files restored from the bin', {
          tags: { itemId: entry.itemId },
          meta: { restored: result.restored, bytes: result.bytes, refused },
        })
        await deps.audit.record({
          action: 'files-restore',
          actorUserId: userId,
          subject: { kind: 'item', id: entry.itemId },
          outcome: result.restored > 0 ? 'ok' : 'skipped',
          detail: { files: result.restored, bytes: result.bytes, refused },
        })
        if (result.restored > 0) {
          await ctx.history.record({
            operation: 'restore',
            userId,
            itemId: entry.itemId,
            title: entry.title,
            files: result.restored,
            bytes: result.bytes,
          })
        }
        return { restored: result.restored, results: [...result.results] }
      }),

    emptyBin: ({ entryId, caller }) =>
      ctx.locked(async () => {
        const { userId } = personAdmin(caller)
        const all = await ctx.records.entries()
        const chosen = entryId === undefined ? all : all.filter((entry) => entry.id === entryId)
        if (entryId !== undefined && chosen.length === 0) {
          throw new FilesError('unknown-entry', entryId)
        }
        const total = { removed: 0, removedBytes: 0, failed: 0 }
        for (const entry of chosen) {
          const result = await purgeEntry(ctx, entry)
          total.removed += result.removed
          total.removedBytes += result.removedBytes
          total.failed += result.failed
        }
        logger.info('bin emptied', { meta: { ...total, entries: chosen.length } })
        await deps.audit.record({
          action: 'files-empty',
          actorUserId: userId,
          outcome: total.failed === 0 ? 'ok' : 'failed',
          detail: { ...total },
        })
        if (total.removed > 0) {
          const [only] = chosen.length === 1 ? chosen : []
          await ctx.history.record({
            operation: 'empty',
            userId,
            itemId: only?.itemId ?? null,
            title: only?.title ?? null,
            files: total.removed,
            bytes: total.removedBytes,
          })
        }
        return total
      }),

    setBinKeepDays: async ({ days, caller }) => {
      const { userId } = personAdmin(caller)
      await deps.setKeepDays(days)
      await deps.audit.record({
        action: 'files-keep-days',
        actorUserId: userId,
        outcome: 'ok',
        detail: { days },
      })
      return { keepDays: days }
    },

    listFileHistory: async ({ limit, caller }) => {
      personAdmin(caller)
      return ctx.history.list(limit ?? DEFAULT_HISTORY, await deps.users())
    },
  }

  return {
    provider,
    recover: () => ctx.locked(() => recoverBin(ctx)),
    expire: () => expireBin(ctx),
  }
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)
