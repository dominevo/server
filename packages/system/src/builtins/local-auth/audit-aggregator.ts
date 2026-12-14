/**
 * The `audit` aggregator: asks every `audit-source` owner, merges by `at`.
 *
 * It owns no rows and keeps no copy (D3, D679): each call asks the owners again.
 * An owner that fails or times out is NAMED in `unanswered` and keeps its
 * cursor — never an empty list standing in for an unknown one (D315, D393).
 */
import {
  type AuditCursor,
  type AuditListInput,
  type AuditListResult,
  type AuditRow,
  type AuditSourcePage,
  type AuditSourceQuery,
  type AuditUnanswered,
  compareAuditRows,
} from '@dominevo/types'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'

/** One owner, as the aggregator calls it. */
export interface AuditSourceHandle {
  readonly id: string
  listAudit(query: AuditSourceQuery): Promise<AuditSourcePage>
}

/** How long one owner has to answer. */
export const AUDIT_SOURCE_TIMEOUT_MS = 5_000
export const AUDIT_DEFAULT_LIMIT = 100

type Cursors = Record<string, AuditCursor | null>

interface Answer {
  readonly rows: readonly AuditRow[]
  readonly hasMore: boolean
}

export async function aggregateAudit(
  sources: readonly AuditSourceHandle[],
  input: AuditListInput,
  timeoutMs: number = AUDIT_SOURCE_TIMEOUT_MS,
): Promise<AuditListResult> {
  const limit = input.limit ?? AUDIT_DEFAULT_LIMIT
  const { source: only, cursor: incoming, limit: _limit, ...filter } = input
  const asked = sources.filter(
    (s) => (only === undefined || s.id === only) && (incoming === undefined || s.id in incoming),
  )
  const settled = await settleSourcesWithTimeout<Answer>(
    asked.map((s): readonly [string, () => Promise<readonly Answer[]>] => [
      s.id,
      async () => {
        const cursor = incoming?.[s.id]
        const page = await s.listAudit({
          ...filter,
          limit,
          ...(cursor === null || cursor === undefined ? {} : { cursor }),
        })
        return [{ rows: page.rows, hasMore: page.hasMore }]
      },
    ]),
    timeoutMs,
  )

  const answered = new Map<string, Answer>()
  const unanswered: AuditUnanswered[] = []
  for (const [id, result] of settled) {
    const answer = result.ok ? result.value[0] : undefined
    if (answer === undefined) {
      unanswered.push({ source: id, reason: result.ok ? 'no answer' : result.error.message })
    } else answered.set(id, answer)
  }

  // A source signs its own rows: one cannot write as another owner.
  const merged = [...answered].flatMap(([id, answer]) =>
    answer.rows.map((r) => ({ ...r, source: id })),
  )
  const rows = merged.toSorted(compareAuditRows).slice(0, limit)

  const lastTaken = new Map<string, AuditRow>()
  const takenCount = new Map<string, number>()
  for (const r of rows) {
    lastTaken.set(r.source, r)
    takenCount.set(r.source, (takenCount.get(r.source) ?? 0) + 1)
  }
  const nextCursor: Cursors = {}
  for (const [id, answer] of answered) {
    const taken = takenCount.get(id) ?? 0
    if (!answer.hasMore && taken === answer.rows.length) continue
    const last = lastTaken.get(id)
    nextCursor[id] = last !== undefined ? { at: last.at, id: last.id } : (incoming?.[id] ?? null)
  }
  for (const { source } of unanswered) nextCursor[source] = incoming?.[source] ?? null
  return {
    rows,
    nextCursor: Object.keys(nextCursor).length === 0 ? null : nextCursor,
    unanswered,
  }
}
