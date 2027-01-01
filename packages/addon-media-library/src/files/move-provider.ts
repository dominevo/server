/** The methods that move a title to another folder; the same administrators as the bin. */
import type { CapCaller, IMediaLibraryProvider, MediaFolderRefusal } from '@dominevo/types'
import type { BinContext } from './context.js'
import { planMove } from './move-plan.js'
import type { MoveRunner } from './move-run.js'
import { resolveTarget } from './targets.js'
import type { Title } from './title.js'

export type MoveMethods = Pick<
  IMediaLibraryProvider,
  'previewMove' | 'startMove' | 'getMoveStatus' | 'stopMove'
>

export interface MoveProviderDeps {
  readonly titleOf: (caller: CapCaller | undefined, itemId: string) => Promise<Title>
  readonly admin: (caller: CapCaller | undefined) => CapCaller
  readonly libraryRoots: (kind: Title['kind']) => Promise<readonly string[]>
}

export function createMoveMethods(
  ctx: BinContext,
  runner: MoveRunner,
  deps: MoveProviderDeps,
): MoveMethods {
  const planned = async (title: Title, folderId: string, folderName: string) => {
    const resolved = await resolveTarget(await deps.libraryRoots(title.kind), folderId, folderName)
    if (!resolved.ok) return { target: null, plan: null, refusal: resolved.refusal }
    const plan = await planMove(ctx, title, resolved.target, await ctx.roots())
    const refusal: MediaFolderRefusal | null =
      runner.movingItem() === null ? plan.refusal : 'move-running'
    return { target: resolved.target, plan, refusal }
  }

  return {
    previewMove: async ({ itemId, folderId, folderName, caller }) => {
      const title = await deps.titleOf(caller, itemId)
      const { target, plan, refusal } = await planned(title, folderId, folderName)
      const free = plan?.freeBytes ?? null
      return {
        from: [...title.folders],
        to: target?.path ?? null,
        videos: plan?.videos ?? 0,
        otherFiles: plan?.otherFiles ?? 0,
        totalBytes: plan?.totalBytes ?? 0,
        copyBytes: plan?.copyBytes ?? 0,
        sameDisk: plan !== null && plan.copyBytes === 0,
        freeBytesAfter:
          free === null || plan === null || free < plan.copyBytes ? null : free - plan.copyBytes,
        sharedManager: title.sharedManager,
        refused: [...(plan?.refused ?? [])],
        present: [...(plan?.present ?? [])],
        refusal,
      }
    },

    startMove: ({ itemId, folderId, folderName, caller }) =>
      ctx.locked(async () => {
        const { userId } = deps.admin(caller)
        const title = await deps.titleOf(caller, itemId)
        const { target, plan, refusal } = await planned(title, folderId, folderName)
        if (target === null || plan === null || refusal !== null) {
          return { operationId: null, refusal }
        }
        const operationId = await runner.start(userId, title, target, plan)
        return { operationId, refusal: operationId === null ? ('move-running' as const) : null }
      }),

    getMoveStatus: async ({ operationId, caller }) => {
      deps.admin(caller)
      return runner.status(operationId)
    },

    stopMove: async ({ operationId, caller }) => {
      deps.admin(caller)
      return { stopping: runner.stop(operationId) }
    },
  }
}
