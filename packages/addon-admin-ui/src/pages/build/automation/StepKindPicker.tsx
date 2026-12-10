/**
 * "+ Step" asks WHICH step first. Nothing is added to the list until a kind is
 * chosen, so a blank step never appears (and never opens a modal) on its own.
 * The shared selector: a popover anchored on the button, a bottom sheet on a phone.
 */
import { Selector, type SelectorOption } from '@dominevo/ui-library'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSelectorLabels } from '../../../lib/use-selector-labels'
import type { ActionKind } from './recipe-parts'

/** What the picker hands back: the kind of step to add. */
export type StepChoice = ActionKind

export interface StepKindOption {
  readonly value: StepChoice
  readonly labelKey: string
}

export interface StepKindPickerProps {
  readonly options: readonly StepKindOption[]
  readonly onPick: (choice: StepChoice) => void
  readonly disabled?: boolean
}

export function StepKindPicker({ options, onPick, disabled = false }: StepKindPickerProps) {
  const { t } = useTranslation()
  const labels = useSelectorLabels()
  const rows: readonly SelectorOption[] = options.map((o) => ({
    value: o.value,
    label: t(o.labelKey),
  }))
  const byValue = new Map(options.map((o) => [o.value as string, o.value]))
  return (
    <Selector
      kind="menu"
      trigger="button"
      testId="add-step"
      label={t('automation.actionList.pickKindTitle', 'Add a step')}
      triggerText={t('automation.actionList.addStep')}
      triggerIcon={<Plus className="h-4 w-4" />}
      options={rows}
      disabled={disabled}
      labels={labels}
      emptyMessage={labels.noMatches}
      onAction={(value) => {
        const choice = byValue.get(value)
        if (choice !== undefined) onPick(choice)
      }}
    />
  )
}
