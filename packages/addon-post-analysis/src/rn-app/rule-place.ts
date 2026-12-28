/**
 * rule-place — whether the rule that is the app's place may open its editor now. A remembered rule waits for the
 * list of its family: only an answer without it says it is gone, a read that failed says nothing.
 */
import { NEW_RULE_ID } from './form/rule-draft-source.js'
import type { EditingRule } from './rule-editor-session.js'

export function ruleKey(rule: EditingRule): string {
  return `${rule.family}:${rule.ruleId}`
}

/** `unread`: the family's list could not be read, so the list is shown and the place is kept. */
export type RulePlaceStatus = 'none' | 'open' | 'waiting' | 'unread' | 'gone'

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
}

export function rulePlaceStatus({
  rule,
  linked,
  shownKey,
  rows,
  read,
}: RulePlaceInput): RulePlaceStatus {
  if (rule === null) return 'none'
  const key = ruleKey(rule)
  if (rule.ruleId === NEW_RULE_ID || shownKey === key) return 'open'
  if (linked !== null && ruleKey(linked) === key) return 'open'
  if (rows.some((row) => ruleKey(row) === key)) return 'open'
  if (read !== null && read.data !== undefined) return 'gone'
  return read !== null && read.error !== null ? 'unread' : 'waiting'
}
