/**
 * Why a Save is blocked or a write came back refused, as data both platforms can word.
 * The wording is the host's (i18n lives there); this module only decides WHICH fields are
 * the problem, under what label, and why. Platform-free.
 */
import type { FormPlan, PlanField } from './form-plan'
import type { FieldError } from './validation'

export interface FormProblem {
  readonly key: string
  /** The field's label as the plan draws it (the key when the schema gave none). */
  readonly label: string
  /** A rule the schema declares and an edit breaks: Save is blocked. */
  readonly error?: FieldError
  /** The provider's own message for a write that did not land. */
  readonly writeMessage?: string
}

function collectLabels(fields: readonly PlanField[], into: Map<string, string>): void {
  for (const field of fields) {
    if (!into.has(field.key)) into.set(field.key, field.label)
    collectLabels(field.children, into)
    for (const tab of field.subTabs) collectLabels(tab.fields, into)
  }
}

/** The label of every field key in the plan (groups and sub-tabs walked). */
export function fieldLabels(plan: FormPlan): ReadonlyMap<string, string> {
  const labels = new Map<string, string>()
  for (const section of plan.sections) collectLabels(section.fields, labels)
  return labels
}

/**
 * The fields that explain why Save cannot go (broken rules) or why a write did not land
 * (provider refusals). A broken rule wins over a write message for the same key: it is what
 * the operator must fix first.
 */
export function collectFormProblems(
  plan: FormPlan,
  blockingErrors: Readonly<Record<string, FieldError>>,
  writeErrors: Readonly<Record<string, string>>,
): readonly FormProblem[] {
  const labels = fieldLabels(plan)
  const labelOf = (key: string): string => labels.get(key) ?? key
  const problems: FormProblem[] = Object.entries(blockingErrors).map(([key, error]) => ({
    key,
    label: labelOf(key),
    error,
  }))
  for (const [key, writeMessage] of Object.entries(writeErrors)) {
    if (key in blockingErrors) continue
    problems.push({ key, label: labelOf(key), writeMessage })
  }
  return problems
}
