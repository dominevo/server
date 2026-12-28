/**
 * The warning for "Run code" steps that seem to use a name a step can no longer reach. One text for
 * every place that saves an automation; it never stops the save, because the reading is a guess.
 */
import { type AutomationAction, codeStepsWithLostNames } from '@dominevo/types'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

export interface LostNamesNoticesProps {
  readonly actions: readonly AutomationAction[]
}

export function LostNamesNotices({ actions }: LostNamesNoticesProps): ReactNode {
  const { t } = useTranslation()
  const lost = useMemo(() => codeStepsWithLostNames(actions), [actions])
  return lost.map(({ step, names }) => (
    <p
      key={step}
      className="rounded border border-warning/40 bg-warning/10 p-3 text-xs text-warning"
      data-testid="automation-lost-names"
    >
      {t('automation.automationEditor.lostNames', { step, names: names.join(', ') })}
    </p>
  ))
}
