/** The methods that give a title another folder; the same administrators as the bin. */
import { join } from 'node:path'
import type { CapCaller, IMediaLibraryProvider, MediaFolderRefusal } from '@dominevo/types'
import { account } from './account.js'
import { applyAdopt, planAdopt } from './adopt.js'
import type { BinContext } from './context.js'
import { isLibraryAbsent } from './destination.js'
import { Tally } from './tally.js'
import {
  diskOf,
  foldersIn,
  isTargetFolder,
  libraryFoldersOf,
  resolveTarget,
  suggestedName,
  titleFolderOf,
} from './targets.js'
import { freeBytesOf, type Title } from './title.js'

export type FolderMethods = Pick<
  IMediaLibraryProvider,
  'listMoveTargets' | 'previewUseFolder' | 'useFolder'
>

export interface FolderProviderDeps {
  readonly titleOf: (caller: CapCaller | undefined, itemId: string) => Promise<Title>
  readonly admin: (caller: CapCaller | undefined) => CapCaller
  /** A move is running: no title changes folder meanwhile. */
  readonly busy: () => Promise<boolean>
}

/** Where the title's files are, by the catalogue: also the ones that are no longer on disk. */
export const titleFoldersOf = (title: Title): readonly string[] => [
  ...new Set(
    title.rows.flatMap((row) =>
      row.filePath === null ? [] : [titleFolderOf(title.kind, row.filePath)],
    ),
  ),
]

export function createFolderMethods(ctx: BinContext, deps: FolderProviderDeps): FolderMethods {
  const planned = async (title: Title, folderId: string, folderName: string) => {
    const targets = await ctx.targets()
    const library = libraryFoldersOf(targets.roots).find((folder) => folder.id === folderId)
    if (library !== undefined && (await isLibraryAbsent(ctx, library.path))) {
      return { target: null, plan: null, refusal: 'library-absent' as const }
    }
    const resolved = await resolveTarget(targets, folderId, folderName)
    if (!resolved.ok) return { target: null, plan: null, refusal: resolved.refusal }
    const plan = await planAdopt(ctx, title, resolved.target)
    const refusal: MediaFolderRefusal | null = (await deps.busy()) ? 'move-running' : plan.refusal
    return { target: resolved.target, plan, refusal }
  }

  return {
    listMoveTargets: async ({ itemId, caller }) => {
      const title = await deps.titleOf(caller, itemId)
      const from = titleFoldersOf(title)
      const targets = await ctx.targets()
      const { roots } = targets
      const disks = new Set(await Promise.all(from.map(diskOf)))
      const folders = await Promise.all(
        libraryFoldersOf(roots).map(async (folder) => {
          const disk = await diskOf(folder.path)
          return {
            id: folder.id,
            path: folder.path,
            freeBytes: await freeBytesOf(folder.path),
            sameDisk: disk !== null && disks.size === 1 && disks.has(disk),
            current: from.some((path) => path.startsWith(`${folder.path}/`)),
            existing: (await foldersIn(folder.path)).filter((name) =>
              isTargetFolder(targets, join(folder.path, name)),
            ),
          }
        }),
      )
      return {
        itemId,
        kind: title.kind,
        from: [...from],
        // A file loose in any library folder, a target or not, is named after the title.
        suggestedName: suggestedName(
          from,
          [...roots, ...(await ctx.roots())],
          title.item.title,
          title.item.year,
        ),
        folders,
      }
    },

    previewUseFolder: async ({ itemId, folderId, folderName, caller }) => {
      const title = await deps.titleOf(caller, itemId)
      const { target, plan, refusal } = await planned(title, folderId, folderName)
      return {
        from: [...titleFoldersOf(title)],
        to: target?.path ?? null,
        found: plan?.found.length ?? 0,
        total: plan?.total ?? 0,
        missing: [...(plan?.missing ?? [])],
        historyLost: plan?.history.lost ?? 0,
        refusal,
      }
    },

    useFolder: ({ itemId, folderId, folderName, caller }) =>
      ctx.locked(async () => {
        const { userId } = deps.admin(caller)
        const title = await deps.titleOf(caller, itemId)
        const { target, plan, refusal } = await planned(title, folderId, folderName)
        const found = plan?.found.length ?? 0
        const total = plan?.total ?? 0
        if (target === null || plan === null || refusal !== null) {
          return { changed: 0, found, total, historyLost: plan?.history.lost ?? 0, refusal }
        }
        const done = new Tally()
        const result = await applyAdopt(ctx, title, target, plan)
        done.files = result.changed
        done.bytes = result.bytes
        await account(ctx, {
          operation: 'use-folder',
          userId,
          itemId,
          title: title.item.title,
          done,
          refused: total - found,
          meta: {},
        })
        const historyLost = plan.history.lost
        return { changed: result.changed, found, total, historyLost, refusal: null }
      }),
  }
}
