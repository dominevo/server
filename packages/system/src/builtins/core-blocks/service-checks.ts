/**
 * What is saved here may compare a value of a service (planning#1662): an automation, a scheduler,
 * an action. The hub runs all three as the house, so the check asks the services door as the house:
 * a person's own place is refused like one that is not there.
 */
import {
  type ActionInput,
  type AddonApi,
  type AutomationRecipe,
  type CoreBlockInput,
  checkServiceComparisons,
  errMsg,
  type IScopedLogger,
  readRecipeLiteral,
  type SchedulerInput,
  type ServiceCheckDoor,
  type ServiceIsLeaf,
  type ServiceValueAnswer,
  type ServiceValueRef,
  serviceLeavesOf,
  stepConditionsOf,
} from '@dominevo/types'

type Steps = AutomationRecipe['actions']

function leavesOfSteps(steps: Steps | ActionInput['steps']): readonly ServiceIsLeaf[] {
  return steps.flatMap((step) =>
    stepConditionsOf(step).flatMap(({ when }) => serviceLeavesOf(when)),
  )
}

export function serviceLeavesOfRecipe(recipe: AutomationRecipe): readonly ServiceIsLeaf[] {
  return [...serviceLeavesOf(recipe.when), ...leavesOfSteps(recipe.actions)]
}

export function serviceLeavesOfAction(steps: ActionInput['steps']): readonly ServiceIsLeaf[] {
  return leavesOfSteps(steps)
}

export function serviceLeavesOfScheduler(scheduler: SchedulerInput): readonly ServiceIsLeaf[] {
  return [
    ...serviceLeavesOf(scheduler.activeWhen),
    ...scheduler.profiles.flatMap((profile) => [
      ...serviceLeavesOf(profile.activeWhen),
      ...profile.points.flatMap((point) => [
        ...serviceLeavesOf(point.conditions),
        ...leavesOfSteps(point.steps),
      ]),
    ]),
  ]
}

/** The recipe of a block; a block of hand-written code names no service that can be found. */
export function serviceLeavesOfBlock(
  block: Pick<Partial<CoreBlockInput>, 'code'>,
): readonly ServiceIsLeaf[] {
  if (block.code === undefined) return []
  const read = readRecipeLiteral(block.code)
  return read.status === 'recipe' ? serviceLeavesOfRecipe(read.recipe) : []
}

/** Why this cannot be saved, or `null`. */
export type ServiceSaveCheck = (
  leaves: readonly ServiceIsLeaf[],
  what: {
    readonly kind: 'automation' | 'scheduler' | 'action'
    readonly name?: string | undefined
  },
) => Promise<string | null>

function needed(api: () => AddonApi | undefined): AddonApi {
  const current = api()
  if (current === undefined) throw new Error('no ctx.api on this node to ask the services through')
  return current
}

/** The services door, asked as the house. */
export function houseServicesDoor(api: () => AddonApi | undefined): ServiceCheckDoor {
  return {
    describe: async () => needed(api).services.describe.query({}),
    listItems: async (service) => needed(api).services.listItems.query({ service }),
  }
}

/** Reads values as the house, one answer per ref. Rejects when the door could not be asked. */
export async function readHouseServices(
  api: () => AddonApi | undefined,
  refs: readonly ServiceValueRef[],
): Promise<readonly ServiceValueAnswer[]> {
  return (await needed(api).services.read.query({ refs: [...refs] })).answers
}

export function serviceSaveCheckOver(
  api: () => AddonApi | undefined,
  logger: IScopedLogger,
): ServiceSaveCheck {
  const door = houseServicesDoor(api)
  return async (leaves, what) => {
    const checked = await checkServiceComparisons(leaves, door).catch((error: unknown) => ({
      status: 'unchecked' as const,
      reason: errMsg(error),
    }))
    if (checked.status === 'refused') {
      logger.warn('save refused: a condition names a service value that cannot be used', {
        meta: { ...what, problem: checked.problem },
      })
      return checked.problem
    }
    if (checked.status === 'unchecked') {
      logger.warn('saved without checking the service it names: it is not known until it answers', {
        meta: { ...what, reason: checked.reason },
      })
    }
    return null
  }
}
