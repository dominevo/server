/**
 * Which automations, schedulers and actions read a value of a service (planning#1662), for the
 * services door. Each store answers for itself: one that cannot be read, or that leaves a row out,
 * is named in `unread`, so that nobody takes a short list for "not used".
 */
import {
  type ActionEntry,
  type AutomationRecipe,
  codeFingerprint,
  type CoreBlock,
  coreBlockSourceKind,
  errMsg,
  type IScopedLogger,
  readRecipeLiteral,
  type Scheduler,
  type ServiceMention,
  type ServiceMentions,
  serviceMentionsOf,
  type ServiceUsageKind,
} from '@dominevo/types'
import {
  serviceLeavesOfAction,
  serviceLeavesOfRecipe,
  serviceLeavesOfScheduler,
} from './service-checks.js'
import { isGeneratedCode } from './automation-template-instances.js'

/** What one store found, and whether it read every row it has. */
interface Part {
  readonly mentions: readonly ServiceMention[]
  readonly complete: boolean
}

type MentionBlock = Pick<CoreBlock, 'id' | 'name' | 'code' | 'source' | 'generatedHash'>

export interface ServiceMentionSources {
  readonly blocks: () => {
    readonly blocks: readonly MentionBlock[]
    readonly complete: boolean
  }
  readonly schedulers: () => Promise<readonly Scheduler[]>
  readonly actions: () => Promise<{
    readonly entries: readonly Pick<ActionEntry, 'id' | 'name' | 'steps'>[]
    readonly complete: boolean
  }>
  readonly logger: IScopedLogger
}

/** Nobody edited it: the recipe it carries says all that it reads. */
function isAsGenerated({ code, generatedHash }: MentionBlock, recipe: AutomationRecipe): boolean {
  return generatedHash === codeFingerprint(code) || isGeneratedCode(code, recipe)
}

/** One block. What code written or edited by hand reads, or a broken recipe, is not known. */
function ofBlock(block: MentionBlock, service: string): Part {
  // a composition has no code, and names no service
  if (coreBlockSourceKind(block) === 'composition') return { mentions: [], complete: true }
  const read = readRecipeLiteral(block.code)
  if (read.status !== 'recipe') return { mentions: [], complete: false }
  const refs = serviceLeavesOfRecipe(read.recipe).map(({ ref }) => ref)
  return {
    mentions: serviceMentionsOf(
      { kind: 'automation', id: block.id, name: block.name },
      refs,
      service,
    ),
    complete: isAsGenerated(block, read.recipe),
  }
}

function ofBlocks(
  { blocks, complete }: ReturnType<ServiceMentionSources['blocks']>,
  service: string,
): Part {
  const parts = blocks.map((block) => ofBlock(block, service))
  return {
    mentions: parts.flatMap(({ mentions }) => mentions),
    complete: complete && parts.every((part) => part.complete),
  }
}

export async function listServiceMentions(
  sources: ServiceMentionSources,
  service: string,
): Promise<ServiceMentions> {
  const part = async (kind: ServiceUsageKind, find: () => Promise<Part>) => {
    const found = await find().catch((error: unknown): Part => {
      sources.logger.warn('the services that a stored thing names could not be read', {
        meta: { kind, service, error: errMsg(error) },
      })
      return { mentions: [], complete: false }
    })
    return { kind, ...found }
  }
  const parts = await Promise.all([
    part('automation', async () => ofBlocks(sources.blocks(), service)),
    part('scheduler', async () => ({
      mentions: (await sources.schedulers()).flatMap((scheduler) =>
        serviceMentionsOf(
          { kind: 'scheduler', id: scheduler.id, name: scheduler.name },
          serviceLeavesOfScheduler(scheduler).map(({ ref }) => ref),
          service,
        ),
      ),
      complete: true,
    })),
    part('action', async () => {
      const { entries, complete } = await sources.actions()
      return {
        mentions: entries.flatMap(({ id, name, steps }) =>
          serviceMentionsOf(
            { kind: 'action', id, name },
            serviceLeavesOfAction(steps ?? []).map(({ ref }) => ref),
            service,
          ),
        ),
        complete,
      }
    }),
  ])
  return {
    mentions: parts.flatMap(({ mentions }) => mentions),
    unread: parts.filter(({ complete }) => !complete).map(({ kind }) => kind),
  }
}
