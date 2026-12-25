/**
 * The core-blocks side of a conditional step (#472): a step's `if` is read on a
 * mirror filled over `ctx.api` (`deviceState.getCapSlice`), the same state
 * every other consumer of the ONE `when` tree reads. A run on behalf of a
 * non-admin may only branch on devices that caller can see — a branch is an
 * answer, and an out-of-scope answer is a leak — so a tree naming any other
 * device (or a stable id, which cannot be proven) reads `unknown`: neither side
 * runs, and the trace says why.
 *
 * A `time-is` leaf reads the site clock: the door reads `system.getSiteLocation`
 * for a tree that holds one (never for a tree that does not). A site that
 * cannot be read is `unknown`, as any other read the guard depends on.
 */
import {
  type AddonApi,
  collectWhenMirrorSources,
  type EvaluateStepCondition,
  evaluateStepCondition,
  errMsg,
  hasTimeLeaves,
  type IScopedLogger,
  siteFor,
  siteWithModes,
  siteWithPhase,
  stableIdMapOf,
  type TimeSite,
  zoneOnlySite,
} from '@dominevo/types'

/** Builds the evaluator for one run, bound to the devices its caller may read (`undefined` = all). */
export type StepConditionDoor = (readable?: readonly number[]) => EvaluateStepCondition

/**
 * The site a `time-is` leaf reads its clock on. Rejects when the site cannot be read; `asker` names
 * who asks in the log.
 */
export async function readConditionSite(
  api: AddonApi,
  asker: string,
  logger?: IScopedLogger,
): Promise<TimeSite> {
  const reading = await api.system.getSiteLocation.query()
  // an unreadable authority is the sun (it logs why); never a refusal of the guard
  const phase = await Promise.resolve()
    .then(() => api.daylightPhase.getPhase.query({}))
    .then((status) => status.phase)
    .catch((err: unknown) => {
      logger?.warn(`${asker}: the daylight phase is unreadable — the sun answers`, {
        meta: { error: errMsg(err) },
      })
      return null
    })
  // the season / holiday authority; an unreadable one leaves a window that names a mode unknown
  const modes = await Promise.resolve()
    .then(() => api.siteModes.getModes.query({}))
    .catch((err: unknown) => {
      logger?.warn(
        `${asker}: the site modes are unreadable — a window naming a season or holiday is unknown`,
        { meta: { error: errMsg(err) } },
      )
      return null
    })
  return siteWithModes(
    siteWithPhase(siteFor(reading) ?? zoneOnlySite(reading.timeZone), { phase }),
    modes,
  )
}

export function conditionDoorOver(
  api: () => AddonApi | undefined,
  logger?: IScopedLogger,
): StepConditionDoor {
  return (readable) => async (when) => {
    const current = api()
    if (current === undefined) {
      return {
        result: 'unknown',
        reason: 'this node has no ctx.api to read state through',
      }
    }
    if (readable !== undefined) {
      const outside = collectWhenMirrorSources(when).filter(
        (source) => source.kind === 'stable' || !readable.includes(source.deviceId),
      )
      if (outside.length > 0) {
        return {
          result: 'unknown',
          reason: 'the condition reads a device this caller was not proven to see',
        }
      }
    }
    // a `time-is` leaf is judged on the site clock: read it with the rest of the state, only when the tree needs it
    let site: TimeSite | undefined
    if (hasTimeLeaves(when)) {
      try {
        site = await readConditionSite(current, 'step guard', logger)
      } catch (error) {
        return {
          result: 'unknown',
          reason: `the site could not be read, so the time window cannot be judged (${
            error instanceof Error ? error.message : String(error)
          })`,
        }
      }
    }
    return evaluateStepCondition(
      when,
      {
        fetchSlice: (deviceId, cap) =>
          current.deviceState.getCapSlice.query({ deviceId, capName: cap, confirmed: true }),
        fetchStableIds: async () =>
          stableIdMapOf(await current.deviceManager.listAll.query({ projection: 'slim' })),
      },
      () => Date.now(),
      undefined,
      site,
    )
  }
}

/** The evaluator a step run is given; `undefined` when the consumer has no door. */
export function stepConditionEvaluator(
  door: StepConditionDoor | undefined,
  readable?: readonly number[],
): EvaluateStepCondition | undefined {
  return door === undefined ? undefined : door(readable)
}

/** The `evaluateCondition` dep of a step run, or nothing (a guarded step then reads `unknown`). */
export function conditionDeps(evaluator: EvaluateStepCondition | undefined): {
  readonly evaluateCondition?: EvaluateStepCondition
} {
  return evaluator === undefined ? {} : { evaluateCondition: evaluator }
}
