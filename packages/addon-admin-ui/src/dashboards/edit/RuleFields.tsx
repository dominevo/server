/** What an automatic list looks for: a kind of device, how it is now, and where. */
import { baseUnitOf, type DeviceRule, type DeviceRuleTest } from '@dominevo/types'
import {
  type DeviceListState,
  FormField,
  QuantityValueInput,
  ScopeSelector,
  Select,
  typedToStored,
  useDeviceManagerListAreas,
} from '@dominevo/ui-library'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parentChoices } from '../../pages/areas/area-model'
import { isNumeric, quantityOf, type RuleKind } from '../widgets/rule-texts'
import { KIND_ORDER, OPERATORS, withKind, withOperator } from './auto-draft'

export interface RuleFieldsProps {
  readonly rule: DeviceRule
  readonly onChange: (rule: DeviceRule) => void
}

const capital = (text: string, language: string): string =>
  text.charAt(0).toLocaleUpperCase(language) + text.slice(1)

interface LimitInputProps {
  readonly kind: RuleKind
  readonly value: number
  readonly label: string
  readonly onChange: (value: number) => void
}

/** Kept in the base unit, typed in the one the person likes. */
function LimitInput({ kind, value, label, onChange }: LimitInputProps): ReactNode {
  const [unit, setUnit] = useState<string | undefined>()
  const quantity = quantityOf(kind)
  const base = quantity && baseUnitOf(quantity)
  if (quantity === undefined || base === undefined) return null
  return (
    <QuantityValueInput
      quantity={quantity}
      storedUnit={base}
      value={value}
      {...(unit !== undefined && { unit })}
      aria-label={label}
      onChange={(typed) => {
        const stored = typedToStored(typed, base)
        setUnit(stored.unit)
        if (stored.value !== undefined) onChange(stored.value)
      }}
    />
  )
}

interface Limit {
  readonly name: 'limit' | 'lowest' | 'highest'
  readonly value: number
  readonly withValue: (value: number) => DeviceRuleTest
}

/** The numbers a test compares with: none, one, or the two ends of a range. */
function limitsOf(test: DeviceRuleTest): readonly Limit[] {
  if (typeof test === 'string') return []
  const { operator, value } = test
  if (!Array.isArray(value)) {
    return [{ name: 'limit', value, withValue: (next) => ({ operator, value: next }) }]
  }
  const [low, high] = value
  return [
    { name: 'lowest', value: low, withValue: (next) => ({ operator, value: [next, high] }) },
    { name: 'highest', value: high, withValue: (next) => ({ operator, value: [low, next] }) },
  ]
}

function TestFields({ rule, onChange }: RuleFieldsProps): ReactNode {
  const { t, i18n } = useTranslation()
  const { kind, test } = rule
  const label = t('dashboards.auto.edit.test')
  const word = (key: string): string => capital(t(`dashboards.auto.${key}`), i18n.language)
  const states = (['active', 'inactive'] as const).map((id) => ({
    value: id as string,
    label: word(`${id}.${kind}`),
  }))
  const operators = OPERATORS.map((id) => ({
    value: id as string,
    label: t(`dashboards.auto.edit.operator.${id}`),
  }))
  // Sensors of different quantities cannot be compared with one number.
  const questions = !isNumeric(kind) ? states : kind === 'numeric' ? [] : operators
  const pick = (value: string): DeviceRuleTest => {
    if (value === 'any' || value === 'active' || value === 'inactive') return value
    const operator = OPERATORS.find((id) => id === value)
    return operator === undefined ? 'any' : withOperator(test, operator)
  }
  const limits = limitsOf(test)
  return (
    <FormField label={label}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select
          aria-label={label}
          className="sm:flex-1"
          value={typeof test === 'string' ? test : test.operator}
          onChange={(event) => onChange({ ...rule, test: pick(event.target.value) })}
          options={[...questions, { value: 'any', label: t('dashboards.auto.edit.any') }]}
        />
        {limits.map(({ value, name, withValue }) => (
          <LimitInput
            key={`${kind}-${name}`}
            kind={kind}
            value={value}
            label={t(`dashboards.auto.edit.${name}`)}
            onChange={(next) => onChange({ ...rule, test: withValue(next) })}
          />
        ))}
      </div>
    </FormField>
  )
}

type Where = 'all' | 'only' | 'except'
const WHERE: readonly Where[] = ['all', 'only', 'except']

function RoomFields({ rule, onChange }: RuleFieldsProps): ReactNode {
  const { t } = useTranslation()
  const areas = useDeviceManagerListAreas()
  const { rooms } = rule
  const where: Where = rooms?.mode ?? 'all'
  const label = t('dashboards.auto.edit.where')
  const state: DeviceListState =
    areas.data !== undefined ? 'answered' : areas.isError ? 'failed' : 'pending'
  const setRooms = (mode: Where, ids: readonly string[]): void => {
    const { rooms: _old, ...others } = rule
    onChange(mode === 'all' ? others : { ...others, rooms: { mode, ids: [...ids] } })
  }
  return (
    <FormField label={label}>
      <ScopeSelector<string, Where>
        ariaLabel={label}
        options={WHERE.map((id) => ({ id, label: t(`dashboards.auto.edit.in.${id}`) }))}
        active={where}
        onActiveChange={(mode) => setRooms(mode, rooms?.ids ?? [])}
        allNote={t('dashboards.auto.edit.newOnes')}
        {...(where !== 'all' && {
          list: {
            items: parentChoices(areas.data ?? [], null).map(({ value, label: name }) => ({
              id: value,
              name,
            })),
            listState: state,
            noun: 'area' as const,
            searchOnly: true,
            value: rooms?.ids ?? [],
            onChange: (ids: string[]) => setRooms(where, ids),
            searchPlaceholder: t('dashboards.auto.edit.findRoom'),
          },
        })}
      />
    </FormField>
  )
}

export function RuleFields(props: RuleFieldsProps): ReactNode {
  const { rule, onChange } = props
  const { t } = useTranslation()
  const label = t('dashboards.auto.edit.kind')
  return (
    <>
      <FormField label={label}>
        <Select
          aria-label={label}
          value={rule.kind}
          onChange={(event) => {
            const kind = KIND_ORDER.find((id) => id === event.target.value)
            if (kind !== undefined) onChange(withKind(rule, kind))
          }}
          options={KIND_ORDER.map((id) => ({ value: id, label: t(`dashboards.auto.kind.${id}`) }))}
        />
      </FormField>
      <TestFields {...props} />
      <RoomFields {...props} />
    </>
  )
}
