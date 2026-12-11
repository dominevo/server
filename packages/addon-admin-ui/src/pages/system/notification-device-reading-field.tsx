/**
 * "Only while a device's number compares true" (`deviceReading` valueType,
 * planning#1145): a station's rain rate above 0 mm/h, a temperature outside a
 * band. One editor — the device value, the comparison, the number (or the two
 * ends of a range) in the field's unit.
 *
 * It is the automation row's own control (`FieldPicker`, `QuantityValueInput`)
 * over the same `getWireableFields` answer, so a field reads here exactly as it
 * does in a condition of an automation. Edits a draft of `conditions.deviceReading`
 * only; the rule saves through the dialog's Save / Discard.
 *
 * `value` is stored in the field's BASE unit (D944); `unit` is what the person
 * picked and is display only. An absent `unit` means the base unit.
 */
import type { NcDeviceReadingCondition, NcDeviceReadingOperator } from '@dominevo/types'
import { baseUnitForQuantity } from '@dominevo/types'
import { Button, Input, QuantityValueInput, Select, typedToStored } from '@dominevo/ui-library'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutomationDevices } from '../build/automation/automation-data'
import {
  FieldPicker,
  type FieldSelection,
  PickerLabel,
  useFieldDescriptor,
} from '../build/automation/FieldPicker'
import { operatorLabel } from '../build/automation/recipe-parts'
import { declaredQuantity } from '../build/automation/ValueInput'

/** What picking a field first writes: "above 0", the rain-rate question. */
const READING_DEFAULT: Pick<NcDeviceReadingCondition, 'operator' | 'value' | 'unit'> = {
  operator: 'gt',
  value: 0,
}

const NO_SELECTION: FieldSelection = { deviceId: 0, cap: '', fieldPath: '' }

const THRESHOLD_OPERATORS = ['gt', 'gte', 'lt', 'lte'] as const
const RANGE_OPERATORS: readonly NcDeviceReadingOperator[] = ['between', 'outside']

export function isRangeOperator(operator: NcDeviceReadingOperator): boolean {
  return RANGE_OPERATORS.includes(operator)
}

/** The comparison's number as a threshold, whatever shape it is stored in. */
function thresholdOf(value: NcDeviceReadingCondition['value']): number {
  return typeof value === 'number' ? value : value[0]
}

/** The comparison's two ends, whatever shape it is stored in. */
function rangeOf(value: NcDeviceReadingCondition['value']): [number, number] {
  return typeof value === 'number' ? [value, value] : [value[0], value[1]]
}

/** `condition` re-shaped for `operator`, keeping the number(s) already typed. */
export function withReadingOperator(
  condition: NcDeviceReadingCondition,
  operator: NcDeviceReadingOperator,
): NcDeviceReadingCondition {
  return {
    ...condition,
    operator,
    value: isRangeOperator(operator) ? rangeOf(condition.value) : thresholdOf(condition.value),
  }
}

/** A different field: the number and the picked unit belonged to the old one's quantity. */
function withReadingField(
  condition: NcDeviceReadingCondition | undefined,
  next: FieldSelection,
): NcDeviceReadingCondition {
  const { unit: _unit, ...rest } = condition ?? READING_DEFAULT
  return { ...rest, ...next }
}

interface DeviceReadingFieldProps {
  readonly value: NcDeviceReadingCondition | undefined
  readonly onChange: (next: NcDeviceReadingCondition | undefined) => void
}

export function DeviceReadingField({ value, onChange }: DeviceReadingFieldProps) {
  const { t } = useTranslation()
  const devices = useAutomationDevices()
  const selection: FieldSelection =
    value === undefined
      ? NO_SELECTION
      : {
          deviceId: value.deviceId,
          cap: value.cap,
          fieldPath: value.fieldPath,
        }
  const descriptor = useFieldDescriptor(selection)
  const quantity = declaredQuantity(descriptor)
  const base = quantity === undefined ? undefined : baseUnitForQuantity(quantity)
  // `undefined` is "not known yet", never "not a number" (D315).
  const notNumeric = descriptor !== undefined && descriptor.kind !== 'number'
  const operatorOptions: { value: NcDeviceReadingOperator; label: string }[] = [
    ...THRESHOLD_OPERATORS.map((operator) => ({ value: operator, label: operatorLabel(operator) })),
    { value: 'between', label: t('system.notificationDeviceReading.between', 'is between') },
    { value: 'outside', label: t('system.notificationDeviceReading.outside', 'is outside') },
  ]

  const renderNumber = (
    current: number,
    label: string,
    setNumber: (next: number, unit?: string) => void,
  ): React.ReactNode =>
    quantity !== undefined && base !== undefined ? (
      <QuantityValueInput
        quantity={quantity}
        storedUnit={base}
        value={current}
        {...(value?.unit !== undefined ? { unit: value.unit } : {})}
        aria-label={label}
        onChange={(typed) => {
          const stored = typedToStored(typed, base)
          setNumber(stored.value, stored.unit)
        }}
      />
    ) : (
      <PlainNumberInput value={current} label={label} onChange={(next) => setNumber(next)} />
    )

  const lowHigh =
    value !== undefined && isRangeOperator(value.operator) ? rangeOf(value.value) : null

  return (
    <div className="space-y-2" data-testid="condition-device-reading">
      <div className="flex flex-wrap items-end gap-2">
        <FieldPicker
          value={selection}
          devices={devices}
          onChange={(next) => onChange(withReadingField(value, next))}
        />
        {value !== undefined && (
          <label className="min-w-[8rem]">
            <PickerLabel>
              {t('system.notificationDeviceReading.comparison', 'Comparison')}
            </PickerLabel>
            <Select
              value={value.operator}
              options={operatorOptions}
              onChange={(e) => {
                const operator = operatorOptions.find((o) => o.value === e.target.value)?.value
                if (operator !== undefined) onChange(withReadingOperator(value, operator))
              }}
            />
          </label>
        )}
      </div>
      {value !== undefined && lowHigh === null && (
        <label className="block min-w-[9rem]">
          <PickerLabel>{t('system.notificationDeviceReading.value', 'Value')}</PickerLabel>
          {renderNumber(
            thresholdOf(value.value),
            t('system.notificationDeviceReading.value', 'Value'),
            (next, unit) =>
              onChange({
                ...value,
                value: next,
                ...(unit !== undefined ? { unit } : {}),
              }),
          )}
        </label>
      )}
      {value !== undefined && lowHigh !== null && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[9rem]">
            <PickerLabel>{t('system.notificationDeviceReading.low', 'From')}</PickerLabel>
            {renderNumber(
              lowHigh[0],
              t('system.notificationDeviceReading.low', 'From'),
              (next, unit) =>
                onChange({
                  ...value,
                  value: [next, lowHigh[1]],
                  ...(unit !== undefined ? { unit } : {}),
                }),
            )}
          </label>
          <label className="min-w-[9rem]">
            <PickerLabel>{t('system.notificationDeviceReading.high', 'To')}</PickerLabel>
            {renderNumber(
              lowHigh[1],
              t('system.notificationDeviceReading.high', 'To'),
              (next, unit) =>
                onChange({
                  ...value,
                  value: [lowHigh[0], next],
                  ...(unit !== undefined ? { unit } : {}),
                }),
            )}
          </label>
        </div>
      )}
      {value !== undefined &&
        lowHigh === null &&
        base === undefined &&
        descriptor !== undefined && (
          <p className="text-caption text-foreground-subtle">
            {t(
              'system.notificationDeviceReading.noUnit',
              'This field has no unit: the number is compared as it is reported.',
            )}
          </p>
        )}
      {notNumeric && (
        <p className="text-caption text-warning" data-testid="nc-device-reading-not-numeric">
          {t(
            'system.notificationDeviceReading.notNumeric',
            'This field is not a number, so the gate can never pass. Pick a numeric field.',
          )}
        </p>
      )}
      {lowHigh !== null && lowHigh[0] > lowHigh[1] && (
        <p className="text-caption text-warning" data-testid="nc-device-reading-range-inverted">
          {t(
            'system.notificationDeviceReading.rangeInverted',
            'The start is above the end, so no value falls in this range.',
          )}
        </p>
      )}
      {value !== undefined && (
        <>
          <p className="text-caption text-foreground-subtle">
            {t(
              'system.notificationDeviceReading.silentWhile',
              'The rule is silent while the comparison does not hold — including when the device is offline or its value is stale.',
            )}
          </p>
          <Button
            variant="ghost"
            size="sm"
            data-testid="nc-device-reading-clear"
            onClick={() => onChange(undefined)}
          >
            {t('system.notificationDeviceReading.clear', 'Remove this condition')}
          </Button>
        </>
      )}
    </div>
  )
}

interface PlainNumberInputProps {
  readonly value: number
  readonly label: string
  readonly onChange: (next: number) => void
}

/**
 * A field with no quantity (a count, an index): a bare number. Keeps what is
 * being typed ("-", "1.") until focus leaves, so a half-typed number is not
 * rewritten under the cursor.
 */
function PlainNumberInput({ value, label, onChange }: PlainNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Input
      type="number"
      className="w-28"
      aria-label={label}
      value={draft ?? String(value)}
      onChange={(e) => {
        setDraft(e.target.value)
        const parsed = Number(e.target.value)
        if (e.target.value !== '' && Number.isFinite(parsed)) onChange(parsed)
      }}
      onBlur={() => setDraft(null)}
    />
  )
}
