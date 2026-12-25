/** From which numbers a computed value changes colour. Kept in the base unit, typed in the one shown. */
import {
  COMPUTED_VALUE_BOUNDS,
  type ComputedThreshold,
  type ComputedTone,
  ComputedToneSchema,
} from '@dominevo/types'
import { Button, FormField, IconButton, Input, Select } from '@dominevo/ui-library'
import { Plus, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { deltaOrReading, nextThreshold } from './value-draft'

export interface ThresholdFieldsProps {
  readonly op: string
  readonly value: readonly ComputedThreshold[]
  /** `null` while nobody knows what the numbers measure. */
  readonly units: { readonly base: string; readonly shown: string } | null
  /** What the value is now, in the unit shown. */
  readonly now: number | null
  readonly onChange: (value: readonly ComputedThreshold[]) => void
}

interface NumberInputProps {
  readonly value: number
  readonly label: string
  readonly onChange: (value: number) => void
}

/** What is typed stays as typed until the field is left: "1," is on its way to a number. */
function NumberInput({ value, label, onChange }: NumberInputProps): ReactNode {
  const [text, setText] = useState<string | null>(null)
  return (
    <Input
      type="number"
      step="any"
      aria-label={label}
      className="w-24"
      value={text ?? String(value)}
      onChange={(event) => {
        setText(event.target.value)
        const typed = event.target.valueAsNumber
        if (Number.isFinite(typed)) onChange(typed)
      }}
      onBlur={() => setText(null)}
    />
  )
}

export function ThresholdFields(props: ThresholdFieldsProps): ReactNode {
  const { op, value, units, now, onChange } = props
  const { t } = useTranslation()
  const label = t('dashboards.value.edit.colours')
  if (units === null) {
    return (
      <FormField label={label}>
        <p className="text-xs text-foreground-muted">{t('dashboards.value.edit.whenRead')}</p>
      </FormField>
    )
  }
  const { base, shown } = units
  const toBase = (one: number): number => deltaOrReading(op, one, shown, base)
  const inShown = value.map(({ from }) => deltaOrReading(op, from, base, shown))
  const change = (index: number, next: Partial<ComputedThreshold>): void =>
    onChange(value.map((one, i) => (i === index ? { ...one, ...next } : one)))
  const add = (): void => {
    const next = nextThreshold(inShown, now)
    onChange([...value, { ...next, from: toBase(next.from) }])
  }
  const tones = ComputedToneSchema.options.map((tone) => ({
    value: tone,
    label: t(`dashboards.value.edit.tone.${tone}`),
  }))
  const toneOf = (id: string): ComputedTone => ComputedToneSchema.catch('normal').parse(id)
  return (
    <FormField label={label} description={t('dashboards.value.edit.lastReached')}>
      <div className="flex flex-col gap-2">
        {value.map(({ tone }, index) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: two rows may have the same number while typing
            key={index}
            className="flex items-center gap-2 text-sm text-foreground"
          >
            <span className="shrink-0">{t('dashboards.value.edit.from')}</span>
            <NumberInput
              value={inShown[index] ?? 0}
              label={t('dashboards.value.edit.from')}
              onChange={(from) => change(index, { from: toBase(from) })}
            />
            {shown !== '' && <span className="shrink-0 text-foreground-muted">{shown}</span>}
            <div className="min-w-0 flex-1">
              <Select
                aria-label={t('dashboards.value.edit.colour')}
                value={tone}
                onChange={(event) => change(index, { tone: toneOf(event.target.value) })}
                options={tones}
              />
            </div>
            <IconButton
              type="button"
              variant="ghost"
              icon={X}
              aria-label={t('dashboards.value.edit.removeThreshold')}
              onClick={() => onChange(value.filter((_, i) => i !== index))}
            />
          </div>
        ))}
        {value.length < COMPUTED_VALUE_BOUNDS.thresholds && (
          <div>
            <Button type="button" size="sm" variant="outline" onClick={add}>
              <Plus className="size-4" aria-hidden />
              {t('dashboards.value.edit.addThreshold')}
            </Button>
          </div>
        )}
      </div>
    </FormField>
  )
}
