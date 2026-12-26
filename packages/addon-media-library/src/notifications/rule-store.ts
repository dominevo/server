/** The stored rules. A read that failed throws; a row that is not a rule is named, never dropped. */
import type { RecordKindHandle, RuleDelivery } from '@dominevo/types'
import {
  ReadyConfigSchema,
  type ReadyConfig,
  type ReadyRuleBody,
  ReadyRuleBodySchema,
} from './record-kinds.js'

const PERSONAL_PREFIX = 'me:'
const READ_PAGE = 200

export interface StoredRule extends Omit<ReadyRuleBody, 'rev'> {
  readonly id: string
  /** 0: a personal rule nobody saved yet. */
  readonly rev: number
}

export interface UnreadableRule {
  readonly id: string
  readonly ownerUserId?: string
}

export interface ReadRules {
  readonly rules: readonly StoredRule[]
  readonly unreadable: readonly UnreadableRule[]
}

export class RuleUnreadableError extends Error {
  constructor(readonly ruleId: string) {
    super(`the stored rule ${ruleId} cannot be read`)
  }
}

export function personalRuleId(userId: string): string {
  return `${PERSONAL_PREFIX}${userId}`
}

export function ownerOfPersonalId(id: string): string | null {
  return id.startsWith(PERSONAL_PREFIX) ? id.slice(PERSONAL_PREFIX.length) : null
}

/** What a person has before they saved anything: off, and sending nowhere. */
export function unsavedRule(userId: string): StoredRule {
  return {
    id: personalRuleId(userId),
    ownerUserId: userId,
    name: '',
    enabled: false,
    config: ReadyConfigSchema.parse({}),
    rev: 0,
    createdAt: 0,
    updatedAt: 0,
  }
}

export interface RuleEdit {
  readonly name: string
  readonly enabled: boolean
  /** Absent: the stored one stays. */
  readonly delivery?: RuleDelivery
  readonly config: ReadyConfig
}

export type RuleEditResult =
  | { readonly status: 'saved' | 'conflict'; readonly rule: StoredRule }
  | { readonly status: 'not-found' }

export class ReadyRuleStore {
  /** One change at a time: a change reads the row it writes over. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly kind: RecordKindHandle<ReadyRuleBody>,
    private readonly now: () => number,
  ) {}

  /** The rule; `null` for a house rule that is not there. */
  async get(id: string): Promise<StoredRule | null> {
    const owner = ownerOfPersonalId(id)
    const row = await this.kind.get(id)
    if (row === null) return owner === null ? null : unsavedRule(owner)
    const parsed = ReadyRuleBodySchema.safeParse(row.data)
    if (!parsed.success) throw new RuleUnreadableError(id)
    return { id, ...parsed.data }
  }

  async list(): Promise<ReadRules> {
    const rules: StoredRule[] = []
    const unreadable: UnreadableRule[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        order: 'id',
        limit: READ_PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const { id, data } of page.records) {
        const parsed = ReadyRuleBodySchema.safeParse(data)
        const owner = ownerOfPersonalId(id)
        if (parsed.success) rules.push({ id, ...parsed.data })
        else unreadable.push({ id, ...(owner !== null ? { ownerUserId: owner } : {}) })
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return { rules, unreadable }
  }

  async create(id: string, edit: RuleEdit): Promise<StoredRule> {
    return this.locked(async () => {
      if ((await this.kind.get(id)) !== null) throw new Error('a new rule got an id already in use')
      const at = this.now()
      const body: ReadyRuleBody = {
        ...edit,
        ownerUserId: null,
        rev: 1,
        createdAt: at,
        updatedAt: at,
      }
      await this.kind.put({ id, data: body })
      return { id, ...body }
    })
  }

  /** Changes a rule, only when it is still at `ifRev` if one is given. No difference, no write. */
  async change(
    id: string,
    ifRev: number | undefined,
    next: (current: StoredRule) => RuleEdit,
  ): Promise<RuleEditResult> {
    return this.locked(async () => {
      const current = await this.get(id)
      if (current === null) return { status: 'not-found' }
      if (ifRev !== undefined && ifRev !== current.rev) return { status: 'conflict', rule: current }
      const { name, enabled, config, delivery = current.delivery } = next(current)
      const same = JSON.stringify([current.name, current.enabled, current.config, current.delivery])
      if (current.rev > 0 && same === JSON.stringify([name, enabled, config, delivery])) {
        return { status: 'saved', rule: current }
      }
      const at = this.now()
      const body: ReadyRuleBody = {
        ownerUserId: current.ownerUserId,
        name,
        enabled,
        ...(delivery !== undefined ? { delivery } : {}),
        config,
        rev: current.rev + 1,
        createdAt: current.rev === 0 ? at : current.createdAt,
        updatedAt: at,
        ...(current.lastSentAt !== undefined ? { lastSentAt: current.lastSentAt } : {}),
      }
      await this.kind.put({ id, data: body })
      return { status: 'saved', rule: { id, ...body } }
    })
  }

  /** Notes that the rule sent something; not a change anybody made, so `rev` stays. */
  async noteSent(id: string): Promise<void> {
    await this.locked(async () => {
      const current = await this.get(id)
      if (current === null || current.rev === 0) return
      const { id: _id, ...body } = current
      await this.kind.put({ id, data: { ...body, lastSentAt: this.now() } })
    })
  }

  async remove(id: string): Promise<boolean> {
    return this.locked(() => this.kind.delete(id))
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }
}
