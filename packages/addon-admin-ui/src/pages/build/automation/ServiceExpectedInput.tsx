/** What a service value is compared to, in the words and the unit the service declares for it. */
import type { ServiceValueDescriptor } from '@dominevo/types'
import { baseUnitForQuantity } from '@dominevo/types'
import {
  Input,
  MultiSelectDropdown,
  QuantityValueInput,
  Select,
  typedToStored,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { DraftNumberInput } from '../flow/DraftNumberInput'
import type { ServiceComparisonDraft } from './service-value-model'
import { CommaListInput, toList, toScalar } from './ValueInput'

export interface ServiceExpectedInputProps {
  readonly draft: ServiceComparisonDraft
  readonly declared: ServiceValueDescriptor
  readonly label: string
  readonly onChange: (next: ServiceComparisonDraft) => void
}

export function ServiceExpectedInput({
  draft,
  declared,
  label,
  onChange,
}: ServiceExpectedInputProps) {
  const { t } = useTranslation()
  const set = (value: ServiceComparisonDraft['value']): void => onChange({ ...draft, value })
  const choices = (declared.enumValues ?? []).map(({ value, label: text }) => ({
    value,
    label: text,
  }))
  // A stored choice the service offers no more is still shown: it is what the condition says.
  const withStored = (stored: readonly string[]): typeof choices => [
    ...choices,
    ...stored
      .filter((one) => one !== '' && !choices.some(({ value }) => value === one))
      .map((one) => ({ value: one, label: one })),
  ]

  if (draft.operator === 'in') {
    const stored = toList(draft.value)
    if (declared.kind !== 'enum') {
      return (
        <CommaListInput
          value={stored}
          numeric={declared.kind === 'number'}
          aria-label={label}
          onChange={(next) => set([...next])}
        />
      )
    }
    const chosen = stored.map(String)
    return (
      <MultiSelectDropdown
        label={t('automation.valueInput.pickValues')}
        options={withStored(chosen).map((one) => ({ id: one.value, label: one.label }))}
        selected={chosen}
        onChange={(next) => set([...next])}
      />
    )
  }

  const stored = toScalar(draft.value)
  switch (declared.kind) {
    case 'number': {
      const base = declared.quantity === null ? undefined : baseUnitForQuantity(declared.quantity)
      const current = typeof stored === 'number' ? stored : undefined
      if (declared.quantity === null || base === undefined || base === '') {
        return (
          <DraftNumberInput
            className="w-20"
            aria-label={label}
            value={current}
            onValue={(next) => {
              if (next !== null) set(next)
            }}
          />
        )
      }
      return (
        <QuantityValueInput
          quantity={declared.quantity}
          storedUnit={base}
          value={current}
          {...(draft.unit === undefined ? {} : { unit: draft.unit })}
          aria-label={label}
          onChange={(typed) => onChange({ ...draft, ...typedToStored(typed, base) })}
        />
      )
    }
    case 'boolean':
      return (
        <Select
          aria-label={label}
          value={String(stored)}
          options={[
            { value: 'true', label: declared.whenTrue ?? t('common.true') },
            { value: 'false', label: declared.whenFalse ?? t('common.false') },
          ]}
          onChange={(e) => set(e.target.value === 'true')}
        />
      )
    case 'enum':
      return (
        <Select
          aria-label={label}
          value={String(stored)}
          options={withStored([String(stored)])}
          onChange={(e) => set(e.target.value)}
        />
      )
    case 'text':
      return (
        <Input
          aria-label={label}
          value={String(stored)}
          placeholder={t('common.valueWord')}
          onChange={(e) => set(e.target.value)}
        />
      )
  }
}
