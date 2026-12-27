/**
 * The stored release rules, one per person and kind. Every change reads the row and writes it back
 * under one lock, so an edit and what the send pass notes never overwrite each other. A failed read
 * throws: it is never "there is no rule".
 */
import type { RecordKindHandle, TimedSummaryLedger } from '@dominevo/types'
import {
  defaultConfigOf,
  RELEASE_KINDS,
  type ReleaseConfig,
  type ReleaseKind,
  type ReleaseRuleBody,
  ReleaseRuleBodySchema,
} from './record-kinds.js'

const READ_PAGE = 200
const RULE_ID = /^release-(tomorrow|week):(.+)$/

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

export interface ReleaseRuleEdit {
  readonly enabled: boolean
  readonly config: ReleaseConfig
}

export interface ReleaseRuleEditResult {
  readonly status: 'saved' | 'conflict'
  readonly rule: ReleaseRule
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

/** Whether what was not sent until now starts to be: switched on, another time, a first target. */
function startsAnew(from: ReleaseRule, to: ReleaseRuleEdit): boolean {
  if (!to.enabled) return false
  return (
    !from.enabled ||
    (from.config.targetIds.length === 0 && to.config.targetIds.length > 0) ||
    JSON.stringify(from.config.schedule) !== JSON.stringify(to.config.schedule)
  )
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
      const { enabled, config } = next(current)
      const same = JSON.stringify([current.enabled, current.config])
      if (current.rev > 0 && same === JSON.stringify([enabled, config])) {
        return { status: 'saved', rule: current }
      }
      const at = this.now()
      const rule: ReleaseRule = {
        ...current,
        enabled,
        config,
        rev: current.rev + 1,
        readySince: startsAnew(current, { enabled, config }) ? at : current.readySince,
        createdAt: current.rev === 0 ? at : current.createdAt,
        updatedAt: at,
      }
      await this.write(rule)
      return { status: 'saved', rule }
    })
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
        ...(tried === undefined
          ? {}
          : { progress: { ...tried, settledTargetIds: [...tried.settledTargetIds] } }),
      })
      return true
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
