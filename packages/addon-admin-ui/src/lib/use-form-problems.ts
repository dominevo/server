/**
 * Words the engine's blocking rules and refused writes for the operator: one line for the Save
 * bar (`problem`) and one message per field (`fieldErrors`, drawn under the field by
 * `ConfigFormBuilder`). The engine decides which fields; the text lives here, in i18n.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  collectFormProblems,
  type FieldError,
  type FormProblem,
  type SettingsFormController,
} from '@dominevo/ui-library'

export interface FormProblemText {
  /** Why Save cannot go or a write did not land; `undefined` when nothing is wrong. */
  readonly problem: string | undefined
  /** A write the provider refused: shown, but Save stays enabled so it can be retried. */
  readonly notice: string | undefined
  /** Field key -> the message drawn under that field. */
  readonly fieldErrors: Readonly<Record<string, string>>
}

type Translate = (key: string, fallback: string, vars?: Record<string, unknown>) => string

function ruleMessage(error: FieldError, t: Translate): string {
  const limit = error.limit
  switch (error.code) {
    case 'required':
      return t('form.problem.required', 'Required')
    case 'not-a-number':
      return t('form.problem.notANumber', 'Must be a number')
    case 'below-min':
      return t('form.problem.belowMin', 'At least {{limit}}', { limit })
    case 'above-max':
      return t('form.problem.aboveMax', 'At most {{limit}}', { limit })
    case 'too-long':
      return t('form.problem.tooLong', 'At most {{limit}} characters', { limit })
    case 'pattern-mismatch':
      return t('form.problem.pattern', 'Not in the expected format')
    case 'not-in-options':
      return t('form.problem.notInOptions', 'Not an available option')
  }
}

function wordProblems(problems: readonly FormProblem[], t: Translate): FormProblemText {
  if (problems.length === 0) return { problem: undefined, notice: undefined, fieldErrors: {} }
  const fieldErrors: Record<string, string> = {}
  const lines: string[] = []
  const notices: string[] = []
  for (const p of problems) {
    if (p.error !== undefined) {
      const message = ruleMessage(p.error, t)
      fieldErrors[p.key] = message
      lines.push(t('form.problem.line', '{{label}}: {{message}}', { label: p.label, message }))
    } else if (p.writeMessage !== undefined) {
      fieldErrors[p.key] = p.writeMessage
      notices.push(
        t('form.problem.writeFailed', 'Could not save {{label}}: {{message}}', {
          label: p.label,
          message: p.writeMessage,
        }),
      )
    }
  }
  return {
    problem: lines.length === 0 ? undefined : lines.join('; '),
    notice: notices.length === 0 ? undefined : notices.join('; '),
    fieldErrors,
  }
}

export function useFormProblems(
  form: Pick<SettingsFormController, 'plan' | 'blockingErrors' | 'writeErrors'>,
): FormProblemText {
  const { t } = useTranslation()
  const { plan, blockingErrors, writeErrors } = form
  return useMemo(
    () =>
      wordProblems(collectFormProblems(plan, blockingErrors, writeErrors), (key, fallback, vars) =>
        t(key, fallback, vars),
      ),
    [plan, blockingErrors, writeErrors, t],
  )
}
