/**
 * DateRangeFilter — preset chips (24h / 7d / 30d / All) plus an optional custom
 * from/to date range (the shared `Selector kind="date"`). Emits a resolved `DateRange` (epoch-ms window);
 * the parent filters the fetched faces client-side.
 *
 * Local state owns the visible selection (which preset is lit, the two date
 * inputs); the parent only consumes the emitted range.
 */
import { useState } from 'react'
import {
  type DateRange,
  type DateRangePreset,
  presetToRange,
  dateInputToStartMs,
  dateInputToEndMs,
} from '../../lib/face-gallery-filters.js'
import { useTranslation } from 'react-i18next'
import { Button, Selector, formatDateInputValue, parseDateInputValue } from '@dominevo/ui-library'

interface DateRangeFilterProps {
  readonly onChange: (next: DateRange) => void
}

type Selection = DateRangePreset | 'custom'

const PRESETS: readonly {
  readonly label?: string
  readonly labelKey?: string
  readonly value: DateRangePreset
}[] = [
  { label: '24h', value: '24h' },
  { label: '7d', value: '7d' },
  { label: '30d', value: '30d' },
  { labelKey: 'common.all', value: 'all' },
]

export function DateRangeFilter({ onChange }: DateRangeFilterProps) {
  const { t, i18n } = useTranslation()
  const [selection, setSelection] = useState<Selection>('all')
  const [fromStr, setFromStr] = useState('')
  const [toStr, setToStr] = useState('')

  function pickPreset(preset: DateRangePreset) {
    setSelection(preset)
    setFromStr('')
    setToStr('')
    onChange(presetToRange(preset, Date.now()))
  }

  function pickCustom(nextFrom: string, nextTo: string) {
    setSelection('custom')
    setFromStr(nextFrom)
    setToStr(nextTo)
    onChange({ fromMs: dateInputToStartMs(nextFrom), toMs: dateInputToEndMs(nextTo) })
  }

  const fromMs = parseDateInputValue(fromStr)
  const toMs = parseDateInputValue(toStr)

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex items-center gap-1 rounded-md border border-border p-0.5">
        {PRESETS.map((p) => (
          <Button
            variant="unstyled"
            key={p.value}
            type="button"
            onClick={() => pickPreset(p.value)}
            className={`rounded px-2.5 py-1 text-caption transition-colors ${
              selection === p.value
                ? 'bg-primary/12 text-primary-text font-medium'
                : 'text-foreground-subtle hover:bg-surface-hover hover:text-foreground'
            }`}
          >
            {p.labelKey !== undefined ? t(p.labelKey) : p.label}
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <Selector
          kind="date"
          label={t('detectionIntelligence.dateRangeFilter.fromDate', 'From date')}
          placeholder={t('detectionIntelligence.dateRangeFilter.fromDate', 'From date')}
          value={fromMs}
          onChange={(ms) => pickCustom(ms === null ? '' : formatDateInputValue(ms), toStr)}
          allowAll
          {...(toMs !== null ? { maxMs: toMs } : {})}
          locale={i18n.language}
          trigger="chip"
        />
        <span className="text-caption text-foreground-subtle">→</span>
        <Selector
          kind="date"
          label={t('detectionIntelligence.dateRangeFilter.toDate', 'To date')}
          placeholder={t('detectionIntelligence.dateRangeFilter.toDate', 'To date')}
          value={toMs}
          onChange={(ms) => pickCustom(fromStr, ms === null ? '' : formatDateInputValue(ms))}
          allowAll
          {...(fromMs !== null ? { minMs: fromMs } : {})}
          locale={i18n.language}
          trigger="chip"
        />
      </div>
    </div>
  )
}
