/**
 * Which widgets a person sees now (planning#765): each visibility condition judged on what that
 * person reaches on their own. A device they cannot see is not read and makes the whole condition
 * `unknown`, so no answer tells a state. `unknown` shows the widget, so nothing here ever throws.
 * A device that answers "no value" was read: a condition that needs the value does not hold.
 *
 * What a person may name of a device they do see is what it offers (`offeredState`): any other field
 * is `unknown` like one that does not exist, or a yes and a no would tell a password letter by letter.
 */
import {
  type AutomationWhen,
  conditionDevices,
  type DashboardCondition,
  type DashboardVerdict,
  errMsg,
  evaluateStepCondition,
  hasTimeLeaves,
  type IScopedLogger,
  type OfferedFields,
  offeredState,
  offersAnyOf,
  readWidgetCondition,
  type TimeSite,
} from '@dominevo/types'
import type { DeviceSight } from './device-reach.js'

/** What a condition is read from. */
export interface ConditionReads {
  readonly slice: (deviceId: number, cap: string) => Promise<unknown>
  /** What the device lets a person name. */
  readonly offered: (deviceId: number) => Promise<OfferedFields>
  /** The clock of the house. */
  readonly site: () => Promise<TimeSite>
}

export interface ConditionJudging {
  readonly conditions: readonly DashboardCondition[]
  /** What the person who looks sees on their own. */
  readonly sight: (deviceId: number) => DeviceSight
  readonly reads: ConditionReads
  readonly now: () => number
  readonly logger: IScopedLogger
}

/** How many reads one call may make, of states and of what devices offer. */
export const MOST_READS = 1_000
/** Nobody waits longer than this for the verdicts: what is not known by then is shown. */
export const JUDGE_TIMEOUT_MS = 10_000

type Verdict = DashboardVerdict['verdict']

function once<K, T>(read: (key: K) => T): (key: K) => T {
  const held = new Map<K, T>()
  return (key) => {
    const answer = held.get(key) ?? read(key)
    held.set(key, answer)
    return answer
  }
}

/** What a cap is called when it was a person who named the field, and not the code of a condition. */
const NAMED = 'named:'

/** Kept apart, so that a condition whose code reads a whole state opens none of it to the others. */
function withNamedReadings(when: AutomationWhen): AutomationWhen {
  switch (when.kind) {
    case 'all':
    case 'any':
      return { ...when, children: when.children.map(withNamedReadings) }
    case 'not':
      return { ...when, child: withNamedReadings(when.child) }
    case 'device-is':
      return { ...when, cap: `${NAMED}${when.cap}` }
    default:
      return when
  }
}

/** Counts the reads of one call and refuses the ones over `MOST_READS`. */
function readBudget(logger: IScopedLogger): () => void {
  let left = MOST_READS
  let isTold = false
  return () => {
    if (left > 0) {
      left -= 1
      return
    }
    if (!isTold) {
      logger.warn('the visibility conditions ask for too many states: the rest is shown', {
        meta: { mostReads: MOST_READS },
      })
    }
    isTold = true
    throw new Error('too many states are asked for at once')
  }
}

/**
 * Each state, what each device offers and the site are read once, however many conditions ask. What
 * the device offers comes first: a capability somebody made up costs no read.
 */
function readOnce(reads: ConditionReads, logger: IScopedLogger) {
  const spend = readBudget(logger)
  const sliceOf = once((deviceId: number) =>
    once(async (cap: string) => {
      spend()
      return reads.slice(deviceId, cap)
    }),
  )
  const offered = once(async (deviceId: number) => {
    spend()
    return reads.offered(deviceId)
  })
  const site = once((_: 'house') => reads.site())
  return {
    fetchSlice: async (deviceId: number, cap: string): Promise<unknown> => {
      const slice = sliceOf(deviceId)
      if (!cap.startsWith(NAMED)) return slice(cap)
      const named = cap.slice(NAMED.length)
      const fields = await offered(deviceId)
      return offersAnyOf(named, fields) ? offeredState(await slice(named), named, fields) : {}
    },
    site: () => site('house'),
  }
}

/** The condition, or why it cannot be judged for this person. */
function legible(
  raw: unknown,
  sight: ConditionJudging['sight'],
): { readonly when: AutomationWhen } | { readonly reason: string } {
  const read = readWidgetCondition(raw)
  if (!read.ok) return { reason: read.problem }
  const { when } = read
  return [...conditionDevices(when)].every((id) => sight(id) === 'seen')
    ? { when }
    : { reason: 'it reads a device this person was not proven to see' }
}

/** One clock for the whole call: `passed` rejects when it runs out. */
function startDeadline(ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const passed = new Promise<never>((_, refuse) => {
    timer = setTimeout(() => refuse(new Error(`no answer in ${ms} ms`)), ms)
  })
  // Without conditions nobody listens to it.
  passed.catch(() => undefined)
  return { passed, stop: () => clearTimeout(timer) }
}

export async function judgeConditions(judging: ConditionJudging): Promise<DashboardVerdict[]> {
  const { conditions, sight, now, logger } = judging
  const reads = readOnce(judging.reads, logger)
  const judge = async ({ widgetId, when: raw }: DashboardCondition): Promise<Verdict> => {
    const read = legible(raw, sight)
    if ('reason' in read) {
      logger.debug('a visibility condition is not judged: the widget is shown', {
        meta: { widgetId, reason: read.reason },
      })
      return 'unknown'
    }
    const { when } = read
    const site = hasTimeLeaves(when) ? await reads.site() : undefined
    const { result, observedFalse } = await evaluateStepCondition(
      withNamedReadings(when),
      { fetchSlice: reads.fetchSlice, fetchStableIds: async () => new Map() },
      now,
      undefined,
      site,
    )
    if (result === 'true') return 'shown'
    return observedFalse ? 'hidden' : 'unknown'
  }
  const deadline = startDeadline(JUDGE_TIMEOUT_MS)
  const answers = conditions.map(async (condition) => {
    try {
      return {
        widgetId: condition.widgetId,
        verdict: await Promise.race([judge(condition), deadline.passed]),
      }
    } catch (error: unknown) {
      logger.warn('a visibility condition could not be judged: the widget is shown', {
        meta: { widgetId: condition.widgetId, error: errMsg(error) },
      })
      return { widgetId: condition.widgetId, verdict: 'unknown' as const }
    }
  })
  return Promise.all(answers).finally(deadline.stop)
}
