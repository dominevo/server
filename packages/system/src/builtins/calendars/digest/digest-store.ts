/**
 * The stored calendar digests. Every change reads the row and writes it back under one lock, so an
 * edit and the producer's own notes never overwrite each other. A failed read throws: it is never
 * "there is no digest".
 */
import type { RecordKindHandle, RecordsAccess } from '@dominevo/types'
import { z } from 'zod'
import { calendarsRecordKinds } from '../record-kinds.js'
import { DigestRuleBodySchema, type DigestRule, type DigestRuleBody } from './digest-rule.js'

const PAGE = 200

export interface UnreadableDigest {
  readonly id: string
  /** As far as the row still says it. */
  readonly ownerUserId?: string
}

export interface StoredDigests {
  /** The rules that exist: one deleted by its owner is not among them. */
  readonly rules: readonly DigestRule[]
  /** The rows that could not be read as a rule. */
  readonly unreadable: readonly UnreadableDigest[]
}

export class DigestRuleUnreadableError extends Error {
  constructor(readonly ruleId: string) {
    super('the stored calendar digest cannot be read')
    this.name = 'DigestRuleUnreadableError'
  }
}

function unreadableRow(id: string, data: unknown): UnreadableDigest {
  const owner = z.object({ ownerUserId: z.string().min(1) }).safeParse(data)
  return owner.success ? { id, ownerUserId: owner.data.ownerUserId } : { id }
}

/** The stored row after a change, or `null` to leave it as it is. */
export type DigestChange = (current: DigestRule) => DigestRuleBody | null

export class DigestStore {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly kind: RecordKindHandle<DigestRuleBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): DigestStore {
    return new DigestStore(records.kind(calendarsRecordKinds['digest-rules']))
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  /** The row under that id, one its owner deleted included. */
  async row(id: string): Promise<DigestRule | null> {
    const stored = await this.kind.get(id)
    if (stored === null) return null
    const parsed = DigestRuleBodySchema.safeParse(stored.data)
    if (!parsed.success) throw new DigestRuleUnreadableError(id)
    return { ...parsed.data, id }
  }

  async get(id: string): Promise<DigestRule | null> {
    const rule = await this.row(id)
    return rule === null || rule.removedAt !== undefined ? null : rule
  }

  async list(): Promise<StoredDigests> {
    const rules: DigestRule[] = []
    const unreadable: UnreadableDigest[] = []
    let cursor: string | undefined
    do {
      const page = await this.kind.query({
        order: 'id',
        limit: PAGE,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) {
        const parsed = DigestRuleBodySchema.safeParse(row.data)
        if (!parsed.success) unreadable.push(unreadableRow(row.id, row.data))
        else if (parsed.data.removedAt === undefined) rules.push({ ...parsed.data, id: row.id })
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return { rules, unreadable }
  }

  /** Stores a rule under an id nothing was ever stored under; `null` when something was. */
  create(id: string, body: DigestRuleBody): Promise<DigestRule | null> {
    return this.locked(async () => {
      if ((await this.row(id)) !== null) return null
      return this.write(id, body)
    })
  }

  /** `null` when the rule is gone, else the row as it is after `change`. */
  update(id: string, change: DigestChange): Promise<DigestRule | null> {
    return this.locked(async () => {
      const current = await this.get(id)
      if (current === null) return null
      const next = change(current)
      return next === null ? current : this.write(id, next)
    })
  }

  /** Deletes a rule; whether there was one. An adopted rule leaves the note that it was deleted. */
  remove(id: string, nowMs: number): Promise<boolean> {
    return this.locked(async () => {
      const current = await this.get(id)
      if (current === null) return false
      if (current.adopted === true) {
        await this.write(id, { ...current, enabled: false, removedAt: nowMs, updatedAt: nowMs })
      } else {
        await this.kind.delete(id)
      }
      return true
    })
  }

  private async write(id: string, body: DigestRuleBody): Promise<DigestRule> {
    const data = DigestRuleBodySchema.parse(body)
    await this.kind.put({ id, data })
    return { ...data, id }
  }
}
