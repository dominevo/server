/**
 * The stored release rules, one per person and kind. Every change reads the row and writes it back
 * under one lock, so an edit and what the send pass notes never overwrite each other. A failed read
 * throws: it is never "there is no rule".
 */
import type { RecordKindHandle, RuleDelivery, TimedSummaryLedger } from '@dominevo/types'
import { addDays, dayOf, dayStartMs } from '../../calendar-day.js'
import { isToldOnce } from '../../library-problems.js'
import {
  defaultConfigOf,
  missingDaysOf,
  RELEASE_KINDS,
  type ReleaseConfig,
  type ReleaseKind,
  type ReleaseRuleBody,
  ReleaseRuleBodySchema,
} from './record-kinds.js'

const READ_PAGE = 200
const RULE_ID = /^release-([a-z]+):(.+)$/

export interface ReleaseRuleRef {
  readonly kind: ReleaseKind
  readonly ownerUserId: string
}

export interface ReleaseRule extends Omit<ReleaseRuleBody, 'rev'> {
  readonly id: string
  readonly kind: ReleaseKind
  /** 0: nobody saved it yet. */
  readonly rev: number
}

export interface UnreadableReleaseRule extends ReleaseRuleRef {
  readonly id: string
}

export interface ReleaseRules {
  readonly rules: readonly ReleaseRule[]
  readonly unreadable: readonly UnreadableReleaseRule[]
}

/** What is known when a rule is given to somebody. */
export interface ReleaseRuleGiven {
  /** `problems` only: the keys of what is wrong now. */
  readonly problems?: readonly string[]
}

export interface ReleaseRuleEdit {
  readonly enabled: boolean
  /** Absent: the stored one stays. */
  readonly delivery?: RuleDelivery
  readonly config: ReleaseConfig
  /** Nobody asked for it: what waits for months, or was wrong already, is not told. */
  readonly given?: ReleaseRuleGiven
}

export interface ReleaseRuleEditResult {
  readonly status: 'saved' | 'conflict'
  readonly rule: ReleaseRule
}

export interface ProblemsNote {
  readonly keys: readonly string[]
  readonly at: number
  readonly forgetBefore: number
}

export type MissingLook = NonNullable<ReleaseRuleBody['missingLook']>

export interface ProblemsSeen {
  /** Problems that are over: one that comes back is a new one. */
  readonly solved: readonly string[]
  /** Absent: as it was. */
  readonly look?: NonNullable<ReleaseRuleBody['problemsLook']>
}

export class ReleaseRuleUnreadableError extends Error {
  constructor(readonly ruleId: string) {
    super('the stored release rule cannot be read')
    this.name = 'ReleaseRuleUnreadableError'
  }
}

export function releaseRuleId({ kind, ownerUserId }: ReleaseRuleRef): string {
  return `release-${kind}:${ownerUserId}`
}

/** Whose rule of which kind an id names; `null`: not a release rule. */
export function releaseRuleRef(id: string): ReleaseRuleRef | null {
  const [, name, ownerUserId] = RULE_ID.exec(id) ?? []
  const kind = RELEASE_KINDS.find((known) => known === name)
  return kind === undefined || ownerUserId === undefined ? null : { kind, ownerUserId }
}

/** What a person has before they saved anything: off, and sending nowhere. */
function unsavedRule(ref: ReleaseRuleRef): ReleaseRule {
  return {
    ...ref,
    id: releaseRuleId(ref),
    enabled: false,
    config: defaultConfigOf(ref.kind),
    rev: 0,
    readySince: 0,
    createdAt: 0,
    updatedAt: 0,
  }
}

/** Whether it was silent until now: switched on, or given its first target. */
function goesOn(from: ReleaseRule, to: ReleaseRuleEdit): boolean {
  if (!to.enabled) return false
  return !from.enabled || (from.config.targetIds.length === 0 && to.config.targetIds.length > 0)
}

/** Whether an hour that passed before now is not owed: it goes on, or has another time. */
function startsAnew(from: ReleaseRule, to: ReleaseRuleEdit): boolean {
  if (!to.enabled) return false
  return (
    goesOn(from, to) || JSON.stringify(from.config.schedule) !== JSON.stringify(to.config.schedule)
  )
}

/** Kinds that remember what each target was told; the store says when they last sent something. */
const PER_TARGET: readonly ReleaseKind[] = ['news', 'missing', 'problems', 'announced', 'dated']

/** Up to where a target that starts now counts as told; `null`: this kind does not go by time. */
function baselineOf(kind: ReleaseKind, config: ReleaseConfig, at: number): number | null {
  if (kind === 'news' || kind === 'announced' || kind === 'dated') return at
  return kind === 'missing' ? dayStartMs(addDays(dayOf(at), -missingDaysOf(config))) : null
}

/** From when each target is told: one that is added, or a rule that goes on, starts now. */
function newsUntilOf(from: ReleaseRule, to: ReleaseRuleEdit, at: number): Record<string, number> {
  const known = goesOn(from, to) ? {} : (from.newsUntil ?? {})
  return Object.fromEntries(to.config.targetIds.map((id) => [id, known[id] ?? at]))
}

export class ReleaseRuleStore {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly kind: RecordKindHandle<ReleaseRuleBody>,
    private readonly now: () => number,
  ) {}

  /** The stored rule; `null` when nobody saved it. */
  async get(id: string): Promise<ReleaseRule | null> {
    const ref = releaseRuleRef(id)
    if (ref === null) return null
    const row = await this.kind.get(id)
    if (row === null) return null
    const parsed = ReleaseRuleBodySchema.safeParse(row.data)
    if (!parsed.success) throw new ReleaseRuleUnreadableError(id)
    return { ...parsed.data, id, kind: ref.kind }
  }

  /** The rule of that person, as it is before they saved it too. */
  async of(ref: ReleaseRuleRef): Promise<ReleaseRule> {
    return (await this.get(releaseRuleId(ref))) ?? unsavedRule(ref)
  }

  /** Every stored rule. */
  async list(): Promise<ReleaseRules> {
    const rules: ReleaseRule[] = []
    const unreadable: UnreadableReleaseRule[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        order: 'id',
        limit: READ_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const { id, data } of page.records) {
        const ref = releaseRuleRef(id)
        if (ref === null) continue
        const parsed = ReleaseRuleBodySchema.safeParse(data)
        if (parsed.success) rules.push({ ...parsed.data, id, kind: ref.kind })
        else unreadable.push({ ...ref, id })
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return { rules, unreadable }
  }

  /** Changes a rule, only when it is still at `ifRev` if one is given. No difference, no write. */
  change(
    ref: ReleaseRuleRef,
    ifRev: number | undefined,
    next: (current: ReleaseRule) => ReleaseRuleEdit,
  ): Promise<ReleaseRuleEditResult> {
    return this.locked(async () => {
      const current = await this.of(ref)
      if (ifRev !== undefined && ifRev !== current.rev) return { status: 'conflict', rule: current }
      const { enabled, config, delivery = current.delivery, given } = next(current)
      const same = JSON.stringify([current.enabled, current.config, current.delivery])
      if (current.rev > 0 && same === JSON.stringify([enabled, config, delivery])) {
        return { status: 'saved', rule: current }
      }
      const at = this.now()
      const baseline = baselineOf(ref.kind, config, at)
      const rule: ReleaseRule = {
        ...current,
        enabled,
        ...(delivery !== undefined ? { delivery } : {}),
        config,
        rev: current.rev + 1,
        readySince: startsAnew(current, { enabled, config }) ? at : current.readySince,
        ...(baseline === null
          ? {}
          : { newsUntil: newsUntilOf(current, { enabled, config }, baseline) }),
        ...(goesOn(current, { enabled, config })
          ? {
              problemsTold: undefined,
              problemsLook: undefined,
              missingLook: undefined,
              problemsKnown: given?.problems === undefined ? undefined : [...given.problems],
              remindFrom: given !== undefined && ref.kind === 'unwatched' ? at : undefined,
            }
          : {}),
        createdAt: current.rev === 0 ? at : current.createdAt,
        updatedAt: at,
      }
      await this.write(rule)
      return { status: 'saved', rule }
    })
  }

  /** Switches the kind on for a person who never saved it; `false` when they did, and nothing changed. */
  async seed(
    ref: ReleaseRuleRef,
    targetIds: readonly string[],
    given: ReleaseRuleGiven = {},
  ): Promise<boolean> {
    const config = { ...defaultConfigOf(ref.kind), targetIds: [...targetIds] }
    const { status } = await this.change(ref, 0, () => ({ enabled: true, config, given }))
    return status === 'saved'
  }

  /** What the send pass keeps with the rule; `false` when there is no such rule any more. */
  note(id: string, change: (ledger: TimedSummaryLedger) => TimedSummaryLedger): Promise<boolean> {
    return this.locked(async () => {
      const current = await this.get(id)
      if (current === null) return false
      const { generatedAt, progress, lastSentAt, ...rule } = current
      const ledger = change({
        ...(generatedAt === undefined ? {} : { generatedAt }),
        ...(progress === undefined ? {} : { progress }),
        ...(lastSentAt === undefined ? {} : { lastSentAt }),
      })
      const { progress: tried, ...noted } = ledger
      await this.write({
        ...rule,
        ...noted,
        // A target with no news is done with the window too, and was sent nothing: `noteUntil` says when.
        ...(PER_TARGET.includes(rule.kind) ? { lastSentAt } : {}),
        ...(tried === undefined
          ? {}
          : { progress: { ...tried, settledTargetIds: [...tried.settledTargetIds] } }),
      })
      return true
    })
  }

  /** That target took what there was up to `until`. */
  noteUntil(id: string, targetId: string, until: number): Promise<void> {
    return this.noteTarget(id, targetId, ({ newsUntil = {} }) => ({
      // Never back: the target may have been chosen again since.
      newsUntil: { ...newsUntil, [targetId]: Math.max(newsUntil[targetId] ?? 0, until) },
    }))
  }

  /** There was nothing to tell those targets up to `until`: they were sent nothing. */
  moveOn(id: string, targetIds: readonly string[], until: number): Promise<void> {
    return this.locked(async () => {
      const current = await this.get(id)
      if (current === null) return
      const known = current.newsUntil ?? {}
      const moved = targetIds
        .filter((targetId) => current.config.targetIds.includes(targetId))
        .map((targetId): [string, number] => [targetId, Math.max(known[targetId] ?? 0, until)])
      await this.write({ ...current, newsUntil: { ...known, ...Object.fromEntries(moved) } })
    })
  }

  /** What a look at the library showed. */
  noteLook(id: string, { solved, look }: ProblemsSeen): Promise<void> {
    return this.locked(async () => {
      const current = await this.get(id)
      if (current === null) return
      const problemsTold = Object.fromEntries(
        Object.entries(current.problemsTold ?? {}).map(([targetId, told]) => [
          targetId,
          Object.fromEntries(Object.entries(told).filter(([key]) => !solved.includes(key))),
        ]),
      )
      const { problemsKnown } = current
      await this.write({
        ...current,
        problemsTold,
        ...(problemsKnown === undefined
          ? {}
          : { problemsKnown: problemsKnown.filter((key) => !solved.includes(key)) }),
        ...(look === undefined ? {} : { problemsLook: look }),
      })
    })
  }

  noteMissingLook(id: string, missingLook: MissingLook): Promise<void> {
    return this.locked(async () => {
      const current = await this.get(id)
      if (current !== null) await this.write({ ...current, missingLook })
    })
  }

  /** That target was told of these problems; what it was told before `forgetBefore` is dropped. */
  noteProblems(
    id: string,
    targetId: string,
    { keys, at, forgetBefore }: ProblemsNote,
  ): Promise<void> {
    return this.noteTarget(id, targetId, ({ problemsTold = {} }) => {
      const recent = Object.entries(problemsTold[targetId] ?? {}).filter(
        ([key, told]) => told >= forgetBefore || isToldOnce(key),
      )
      const told = Object.fromEntries([
        ...recent,
        ...keys.map((key): [string, number] => [key, at]),
      ])
      return { problemsTold: { ...problemsTold, [targetId]: told } }
    })
  }

  private noteTarget(
    id: string,
    targetId: string,
    next: (rule: ReleaseRule) => Partial<ReleaseRuleBody>,
  ): Promise<void> {
    return this.locked(async () => {
      const current = await this.get(id)
      if (current === null || !current.config.targetIds.includes(targetId)) return
      await this.write({ ...current, ...next(current), lastSentAt: this.now() })
    })
  }

  remove(id: string): Promise<boolean> {
    return this.locked(() => this.kind.delete(id))
  }

  private async write({ id, kind: _kind, ...body }: ReleaseRule): Promise<void> {
    await this.kind.put({ id, data: ReleaseRuleBodySchema.parse(body) })
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }
}
