/**
 * What every rule-editor sub-screen receives. The draft is the store's; a
 * section edits it only through `patch`, so its edits survive the pop.
 */
import type { NcRuleKind } from '@dominevo/types'
import type { NcRuleFormState } from '../../form/rule-editor.js'
import type { NcConditionDescriptor, NcTargetOverrides, NcViewerRule } from '../../form/nc-wire.js'
import type { NcRuleDraft } from '../../form/rule-draft.js'
import type { RuleAiState } from '../use-rule-draft.js'

export interface RuleSectionProps {
  readonly draft: NcRuleDraft
  readonly patch: (p: Partial<NcRuleFormState>) => void
  readonly kind: NcRuleKind
  readonly catalog: readonly NcConditionDescriptor[]
  /** The stored rule, `null` for a new one — what a dry-run preserves across the edit. */
  readonly rule: NcViewerRule | null
  /** The per-notifier overrides as they stand (draft, else stored) and how a section edits them. */
  readonly overrides: NcTargetOverrides
  readonly setOverrides: (next: NcTargetOverrides) => void
  /** The draft's AI section (a side table with its own write, read by the notification section). */
  readonly ai: RuleAiState
}
