/**
 * The service values the schedulers name (planning#1662), held in memory for the engine.
 *
 * They are asked for beside the engine's chain and never on it: a service that is slow to answer
 * holds back no scheduler that does not name it. What does name one that was never asked for waits
 * for that first answer, whatever it says ({@link SchedulerServices.isWaiting}), and for no longer
 * than {@link SERVICE_FIRST_ANSWER_MS}; from then on it is judged on what is held.
 */
import {
  type AutomationWhen,
  type LoadServiceValues,
  type Scheduler,
  type SchedulerPoint,
  type ServiceChange,
  serviceLeavesOf,
  serviceRefKey,
  type ServiceValueAnswer,
  ServiceValueDirectory,
  type ServiceValueRef,
} from '@dominevo/types'
import { serviceLeavesOfAction, serviceLeavesOfScheduler } from '../service-checks.js'
import type { SchedulerClock } from './scheduler-types.js'

/** A service value that is due, or could not be read, is asked for again after this at the soonest. */
const SERVICE_READ_GAP_MS = 15_000
/** The longest anything waits for the first answer about a value, counted from when it is named. */
export const SERVICE_FIRST_ANSWER_MS = 10_000

export interface SchedulerServicesDeps {
  readonly clock: SchedulerClock
  readonly read: LoadServiceValues
  /** The values were asked for: judge again who names one. */
  readonly onAsked: () => void
}

const refsOf = (trees: readonly (AutomationWhen | undefined)[]): readonly ServiceValueRef[] =>
  trees.flatMap((tree) => serviceLeavesOf(tree).map(({ ref }) => ref))

/** What says which profile is in force. */
const selectionTrees = (s: Scheduler): readonly (AutomationWhen | undefined)[] => [
  s.activeWhen,
  ...s.profiles.map((profile) => profile.activeWhen),
]

/** The values that decide whether a point runs, and which of its steps. */
export function serviceRefsOfPoint(
  s: Scheduler,
  point: SchedulerPoint,
): readonly ServiceValueRef[] {
  return [
    ...refsOf([...selectionTrees(s), point.conditions]),
    ...serviceLeavesOfAction(point.steps).map(({ ref }) => ref),
  ]
}

/** The values that decide which hold is in force. */
export function serviceRefsOfHolds(s: Scheduler): readonly ServiceValueRef[] {
  const holds = s.profiles.flatMap(({ points }) => points.filter(({ mode }) => mode === 'hold'))
  return refsOf([...selectionTrees(s), ...holds.map((point) => point.conditions)])
}

export class SchedulerServices {
  private readonly directory: ServiceValueDirectory
  private refs: readonly ServiceValueRef[] = []
  /** The values that answered, failed, or were waited for long enough. */
  private asked: ReadonlySet<string> = new Set()
  /** Until when the first answer about each of the others is waited for. */
  private waitedUntil: ReadonlyMap<string, number> = new Map()
  private timer: unknown = null
  private waitTimer: unknown = null
  private disposed = false

  constructor(private readonly deps: SchedulerServicesDeps) {
    this.directory = new ServiceValueDirectory(deps.read, () => deps.clock.now())
  }

  /** Hold what these schedulers name from now on, and ask for what is due. Returns at once. */
  watch(schedulers: readonly Scheduler[]): void {
    this.refs = schedulers
      .filter(({ enabled }) => enabled)
      .flatMap((s) => serviceLeavesOfScheduler(s).map(({ ref }) => ref))
    const until = this.deps.clock.now() + SERVICE_FIRST_ANSWER_MS
    this.waitedUntil = new Map(
      this.refs
        .map(serviceRefKey)
        .filter((key) => !this.asked.has(key))
        .map((key) => [key, this.waitedUntil.get(key) ?? until]),
    )
    this.armWait()
    void this.ask()
  }

  /** `service.changed`: ask for the values it may have moved. */
  changed(change: ServiceChange): void {
    if (this.directory.changed(change)) void this.ask()
  }

  heldOf(refs: readonly ServiceValueRef[]): ReadonlyMap<string, ServiceValueAnswer> {
    return this.directory.heldOf(refs)
  }

  /** The first answer about one of these is still waited for: so does what it decides. */
  isWaiting(refs: readonly ServiceValueRef[]): boolean {
    return refs.some((ref) => this.waitedUntil.has(serviceRefKey(ref)))
  }

  dispose(): void {
    this.disposed = true
    this.disarm()
    this.disarmWait()
  }

  private stopWaitingFor(keys: readonly string[]): void {
    this.asked = new Set([...this.asked, ...keys])
    this.waitedUntil = new Map([...this.waitedUntil].filter(([key]) => !this.asked.has(key)))
    this.armWait()
  }

  private disarmWait(): void {
    if (this.waitTimer !== null) this.deps.clock.clearTimer(this.waitTimer)
    this.waitTimer = null
  }

  /** Whatever the door does, a value nobody heard about by then is not known, and is judged so. */
  private armWait(): void {
    this.disarmWait()
    if (this.disposed || this.waitedUntil.size === 0) return
    const next = Math.min(...this.waitedUntil.values())
    this.waitTimer = this.deps.clock.setTimer(
      () => {
        const now = this.deps.clock.now()
        const over = [...this.waitedUntil].filter(([, until]) => until <= now)
        this.stopWaitingFor(over.map(([key]) => key))
        if (over.length > 0) this.deps.onAsked()
      },
      Math.max(0, next - this.deps.clock.now()),
    )
  }

  private async ask(): Promise<void> {
    const { refs } = this
    this.disarm()
    if (this.disposed || refs.length === 0) return
    await this.directory.refresh(refs)
    this.stopWaitingFor(refs.map(serviceRefKey))
    this.arm()
    this.deps.onAsked()
  }

  private disarm(): void {
    if (this.timer !== null) this.deps.clock.clearTimer(this.timer)
    this.timer = null
  }

  /** One timer for the soonest value whose time is over: a dropped event only delays. */
  private arm(): void {
    this.disarm()
    const due = this.directory.nextDueAtMs(this.refs)
    if (due === null || this.disposed) return
    const delay = Math.max(due - this.deps.clock.now(), SERVICE_READ_GAP_MS)
    this.timer = this.deps.clock.setTimer(() => {
      this.timer = null
      void this.ask()
    }, delay)
  }
}
