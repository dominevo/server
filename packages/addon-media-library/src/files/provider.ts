/**
 * The file and bin methods of `media-library`. Every one of them is for an administrator who signed
 * in themselves: a regular person, a token and a phone's own credential are refused.
 */
import type { CapCaller, IMediaLibraryProvider } from '@dominevo/types'
import type { DominevoUserRef } from '../plex-users.js'
import type { ItemRow } from '../rows.js'
import { account } from './account.js'
import { BinContext, type BinDeps } from './context.js'
import { isInBinOf } from './disk.js'
import { createFolderMethods, type FolderMethods } from './folder-provider.js'
import { createMoveNotices, type TellMoveEnded } from './move-notice.js'
import { createMoveMethods, type MoveMethods } from './move-provider.js'
import { createMoveRunner } from './move-run.js'
import { type FollowsOfTitle, followOf, refetchedOf, type TitleFollows } from './follows.js'
import { moveToBin, type Selection, selectionOf, stateDeps, stopFetchingOf } from './move.js'
import { daysLeftOf, expireBin, lengthenEntries, purgeEntry } from './purge.js'
import { recoverBin, restoreEntry } from './restore.js'
import { Tally } from './tally.js'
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
> &
  FolderMethods &
  MoveMethods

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
  /** Raises the notification of a move that ended. */
  readonly tellMoveEnded: TellMoveEnded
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
  /** A pass: settles what was interrupted, ages the entries and deletes those whose days are over. */
  readonly expire: () => Promise<void>
  /** Resolves when no move is running and no notification of one is being raised. */
  readonly moved: () => Promise<void>
  /** Drops the timer of a notification that is still owed; the next start raises it. */
  readonly dispose: () => void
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
      stopFetching: stopFetchingOf(title, followed, selection.whole),
    }
  }

  const notices = createMoveNotices(ctx, deps.tellMoveEnded)
  const runner = createMoveRunner(ctx, () => void notices.flush())
  ctx.moving = runner.moving
  const folders = {
    titleOf: async (caller: CapCaller | undefined, itemId: string) =>
      titleOf(personAdmin(caller).userId, itemId),
    admin: personAdmin,
  }

  const provider: MediaFiles = {
    ...createMoveMethods(ctx, runner, folders),
    ...createFolderMethods(ctx, { ...folders, busy: async () => (await runner.moving()).size > 0 }),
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
        if (stopFetching && plan.followed && title.kind === 'series' && !selection.whole) {
          throw new FilesError(
            'stop-fetching-unavailable',
            'single episodes of a followed series cannot be dropped',
          )
        }
        const done = new Tally()
        let refused: number | null = null
        let reasons: readonly string[] = []
        let stopped = false
        try {
          const result = await moveToBin(ctx, userId, title, selection, done.add)
          if (stopFetching && plan.follow !== null && result.all) {
            await deps.follows.unfollow(plan.follow.id)
            stopped = true
          }
          refused = result.results.length - result.moved
          reasons = [...new Set(result.results.flatMap((r) => r.refusal ?? []))]
          return {
            entryId: result.entryId,
            moved: result.moved,
            movedBytes: result.movedBytes,
            results: [...result.results],
            stoppedFetching: stopped,
          }
        } finally {
          await account(ctx, {
            operation: 'bin',
            userId,
            itemId,
            title: title.item.title,
            done,
            refused,
            meta: { stoppedFetching: stopped, reasons },
          })
        }
      }),

    listBin: async ({ caller }) => {
      personAdmin(caller)
      const keepDays = await deps.keepDays()
      const roots = await deps.roots()
      const files = (await ctx.records.files()).filter((file) => file.state === 'binned')
      const listed = await Promise.all(
        (await ctx.records.entries()).map(async (entry) => {
          const held = files.filter((file) => file.entryId === entry.id)
          const there = await Promise.all(held.map((file) => isInBinOf(file.binPath, roots)))
          return {
            id: entry.id,
            itemId: entry.itemId,
            title: entry.title,
            kind: entry.kind,
            files: held.length,
            bytes: sum(held.map((file) => file.sizeBytes)),
            binnedAt: entry.binnedAt,
            daysLeft: daysLeftOf(entry, deps.now(), keepDays),
            folder: there.every(Boolean) ? ('configured' as const) : ('not-configured' as const),
          }
        }),
      )
      const entries = listed
        .filter((entry) => entry.files > 0)
        .toSorted((a, b) => (b.binnedAt ?? 0) - (a.binnedAt ?? 0))
      return { keepDays, totalBytes: sum(entries.map((entry) => entry.bytes)), entries }
    },

    restoreBinEntry: ({ entryId, caller }) =>
      ctx.locked(async () => {
        const { userId } = personAdmin(caller)
        const entry = await ctx.records.entry(entryId)
        if (entry === undefined) throw new FilesError('unknown-entry', entryId)
        const done = new Tally()
        let refused: number | null = null
        try {
          const result = await restoreEntry(ctx, entry, done.add)
          refused = result.results.length - result.restored
          return { restored: result.restored, results: [...result.results] }
        } finally {
          await account(ctx, {
            operation: 'restore',
            userId,
            itemId: entry.itemId,
            title: entry.title,
            done,
            refused,
            meta: {},
          })
        }
      }),

    emptyBin: ({ entryId, caller }) =>
      ctx.locked(async () => {
        const { userId } = personAdmin(caller)
        const all = await ctx.records.entries()
        const chosen = entryId === undefined ? all : all.filter((entry) => entry.id === entryId)
        if (entryId !== undefined && chosen.length === 0) {
          throw new FilesError('unknown-entry', entryId)
        }
        const roots = await ctx.roots()
        const done = new Tally()
        const total = { removed: 0, removedBytes: 0, failed: 0 }
        let completed = false
        try {
          for (const entry of chosen) {
            const result = await purgeEntry(ctx, entry, roots, done.add)
            total.failed += result.failed
          }
          completed = true
        } finally {
          total.removed = done.files
          total.removedBytes = done.bytes
          logger.info('bin emptied', { meta: { ...total, entries: chosen.length, completed } })
          await deps.audit.record({
            action: 'files-empty',
            actorUserId: userId,
            outcome: completed && total.failed === 0 ? 'ok' : 'failed',
            detail: { ...total },
          })
          if (done.files > 0) {
            const [only] = chosen.length === 1 ? chosen : []
            await ctx.history.record({
              operation: 'empty',
              userId,
              itemId: only?.itemId ?? null,
              title: only?.title ?? null,
              files: done.files,
              bytes: done.bytes,
            })
          }
        }
        return total
      }),

    setBinKeepDays: async ({ days, caller }) => {
      const { userId } = personAdmin(caller)
      await deps.setKeepDays(days)
      await ctx.locked(() => lengthenEntries(ctx, days))
      await deps.audit.record({
        action: 'files-keep-days',
        actorUserId: userId,
        outcome: 'ok',
        detail: { days },
      })
      return { keepDays: days }
    },

    listFileHistory: async ({ limit, itemId, caller }) => {
      personAdmin(caller)
      return ctx.history.list(limit ?? DEFAULT_HISTORY, await deps.users(), itemId)
    },
  }

  return {
    provider,
    recover: async () => {
      await ctx.locked(() => recoverBin(ctx))
      runner.recover()
    },
    expire: async () => {
      await ctx.locked(async () => {
        await recoverBin(ctx)
        await expireBin(ctx)
      })
      runner.recover()
    },
    moved: async () => {
      await runner.settled()
      await notices.settled()
    },
    dispose: notices.dispose,
  }
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)
