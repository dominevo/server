/**
 * How a source issue reads to the operator. A rule the schema states in its own
 * words (a `custom` refinement) is shown as the schema wrote it; a generic Zod
 * issue (too short, wrong shape) gets a sentence in the operator's language.
 */
import type { TFunction } from 'i18next'
import type { SourceIssue } from './remote-config-model'

export function issueText(issue: SourceIssue, t: TFunction): string {
  return t(`remote.sources.error.${issue.field}.${issue.code}`, { defaultValue: issue.message })
}

/** The fields the dialog shows issues under. */
export type SourceDialogField = 'name' | 'number'

/** The issues for one field of the dialog. */
export function issuesFor(
  issues: readonly SourceIssue[],
  field: SourceDialogField,
): readonly SourceIssue[] {
  return issues.filter((i) =>
    field === 'name' ? i.field === 'name' || i.field === 'id' : i.field === 'number' || i.field === 'binding',
  )
}
