/**
 * rule-place — whether the rule that is the app's place may open its editor now. A remembered rule waits for the
 * list of its family, for a moment, and never opens over a table the person can already use. Only an answer without
 * it says it is gone; a read that failed or is slow says nothing.
 */
import { NEW_RULE_ID } from './form/rule-draft-source.js'
import type { EditingRule } from './rule-editor-session.js'

export function ruleKey(rule: EditingRule): string {
  return `${rule.family}:${rule.ruleId}`
}

/** How long the table waits for the list a remembered rule is in. */
export const RULE_RECALL_TIMEOUT_MS = 1_000

/** `kept`: not opened by itself (any more), and still the place. */
export type RulePlaceStatus = 'none' | 'open' | 'waiting' | 'kept' | 'gone'

export interface FamilyRead {
  readonly data: unknown
  readonly error: string | null
}

export interface RulePlaceInput {
  readonly rule: EditingRule | null
  readonly linked: EditingRule | null
  /** The {@link ruleKey} of the rule whose editor has already opened. */
  readonly shownKey: string | null
  readonly rows: readonly EditingRule[]
  /** The list of the rule's family. */
  readonly read: FamilyRead | null
  /** The wait is over. */
  readonly late: boolean
  /** The table has been usable: nothing opens by itself any more. */
  readonly settled: boolean
}

export function rulePlaceStatus({
  rule,
  linked,
  shownKey,
  rows,
  read,
  late,
  settled,
}: RulePlaceInput): RulePlaceStatus {
  if (rule === null) return 'none'
  const key = ruleKey(rule)
  if (rule.ruleId === NEW_RULE_ID || shownKey === key) return 'open'
  if (linked !== null && ruleKey(linked) === key) return 'open'
  if (rows.some((row) => ruleKey(row) === key)) return settled ? 'kept' : 'open'
  if (read !== null && read.data !== undefined) return 'gone'
  return late || settled || (read !== null && read.error !== null) ? 'kept' : 'waiting'
}
