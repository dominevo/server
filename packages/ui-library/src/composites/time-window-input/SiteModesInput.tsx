/**
 * The optional season / holiday clause of a time window or a notification schedule
 * (planning#1137): "Season: any / summer / winter" and "Holiday: any / yes / no". `any` leaves the
 * key out; with both on `any` the clause is absent (`onChange(undefined)`), because the schema
 * refuses an empty one. The values are the site modes the hub judges (System settings), never
 * evaluated here.
 */
import type { ModeClause } from '@dominevo/types'
import { type ReactNode } from 'react'
import { useUiText } from '../../contexts/ui-text.js'
import { Select } from '../../primitives/select.js'
import {
  type HolidayChoice,
  type SeasonChoice,
  holidayChoiceOf,
  seasonChoiceOf,
  withModeChoice,
} from './time-window-model.js'

export interface SiteModesInputProps {
  readonly value: ModeClause | undefined
  readonly onChange: (next: ModeClause | undefined) => void
  readonly disabled?: boolean
  /** Prefix of the test ids: `<p>-season`, `<p>-holiday`. */
  readonly testIdPrefix?: string
}

const SEASONS: readonly SeasonChoice[] = ['any', 'summer', 'winter']
const HOLIDAYS: readonly HolidayChoice[] = ['any', 'yes', 'no']

const SEASON_LABEL: Readonly<Record<SeasonChoice, readonly [string, string]>> = {
  any: ['uiLibrary.siteModes.any', 'Any'],
  summer: ['uiLibrary.siteModes.summer', 'Summer'],
  winter: ['uiLibrary.siteModes.winter', 'Winter'],
}
const HOLIDAY_LABEL: Readonly<Record<HolidayChoice, readonly [string, string]>> = {
  any: ['uiLibrary.siteModes.any', 'Any'],
  yes: ['uiLibrary.siteModes.holidayYes', 'Holiday'],
  no: ['uiLibrary.siteModes.holidayNo', 'Not a holiday'],
}

export function SiteModesInput({
  value,
  onChange,
  disabled = false,
  testIdPrefix = 'site-modes',
}: SiteModesInputProps): ReactNode {
  const t = useUiText()
  const season = seasonChoiceOf(value)
  const holiday = holidayChoiceOf(value)
  const seasonLabel = t('uiLibrary.siteModes.season', 'Season')
  const holidayLabel = t('uiLibrary.siteModes.holiday', 'Holiday')
  return (
    <div
      className="flex flex-wrap items-end gap-x-4 gap-y-2"
      data-testid={`${testIdPrefix}-fields`}
    >
      <label>
        <span className="mb-1 block text-xs font-medium text-foreground-muted">{seasonLabel}</span>
        <Select
          wrapperClassName="relative w-36"
          aria-label={seasonLabel}
          disabled={disabled}
          value={season}
          options={SEASONS.map((s) => ({
            value: s,
            label: t(SEASON_LABEL[s][0], SEASON_LABEL[s][1]),
          }))}
          onChange={(e) => {
            const next = SEASONS.find((s) => s === e.target.value)
            if (next !== undefined) onChange(withModeChoice(value, { season: next }))
          }}
        />
      </label>
      <label>
        <span className="mb-1 block text-xs font-medium text-foreground-muted">{holidayLabel}</span>
        <Select
          wrapperClassName="relative w-40"
          aria-label={holidayLabel}
          disabled={disabled}
          value={holiday}
          options={HOLIDAYS.map((h) => ({
            value: h,
            label: t(HOLIDAY_LABEL[h][0], HOLIDAY_LABEL[h][1]),
          }))}
          onChange={(e) => {
            const next = HOLIDAYS.find((h) => h === e.target.value)
            if (next !== undefined) onChange(withModeChoice(value, { holiday: next }))
          }}
        />
      </label>
    </div>
  )
}
