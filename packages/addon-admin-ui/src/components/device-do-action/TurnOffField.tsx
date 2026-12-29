/**
 * The "Turn off" row of a "Turn on" action: never, after a time, or when the area that started
 * it is empty (D1315). One row for every place that picks an action: the links, the automations,
 * the templates and the remote buttons.
 *
 * It holds a draft of its host and never writes by itself. A time outside the bounds stays in the
 * fields, marked, and is not drafted.
 */
import {
  AREA_UNREAD_LIMIT_MS,
  ON_FOR_MAX_SECONDS,
  type OnForSpec,
  onForCeilingSeconds,
} from '@dominevo/types'
import { DurationInput, InfoHint, Select } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatSeconds } from '../../pages/system/notification-digest.helpers'
import { DEFAULT_ON_FOR_SECONDS } from './turn-off'

const MIN_SECONDS = 1

const MODES = ['never', 'time', 'area'] as const
type TurnOffMode = (typeof MODES)[number]

/** The variable that holds the time, when the time is not a fixed one. */
function variableOf(value: OnForSpec | undefined): string | null {
  return typeof value?.seconds === 'object' ? value.seconds.$var : null
}

function modeOf(value: OnForSpec | undefined): TurnOffMode {
  if (value === undefined) return 'never'
  return value.whenAreaEmpty === true ? 'area' : 'time'
}

export interface TurnOffFieldProps {
  readonly value: OnForSpec | undefined
  /** An area of a camera starts it, so "when the area is empty" has a meaning. */
  readonly byArea: boolean
  /** The most the device may be left on for; one day when absent. */
  readonly maxSeconds?: number
  readonly disabled?: boolean
  readonly testId: string
  readonly onChange: (next: OnForSpec | undefined) => void
}

export function TurnOffField({
  value,
  byArea,
  maxSeconds = ON_FOR_MAX_SECONDS,
  disabled = false,
  testId,
  onChange,
}: TurnOffFieldProps): ReactNode {
  const { t } = useTranslation()
  const mode = modeOf(value)
  const variable = variableOf(value)
  const seconds =
    value === undefined || variable !== null
      ? Math.min(DEFAULT_ON_FOR_SECONDS, maxSeconds)
      : onForCeilingSeconds(value)
  const drafted = (next: TurnOffMode, time: number): OnForSpec | undefined =>
    next === 'never'
      ? undefined
      : { seconds: time, ...(next === 'area' ? { whenAreaEmpty: true as const } : {}) }
  const offered = MODES.filter((m) => m !== 'area' || byArea || mode === 'area')
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-testid={`${testId}-row`}>
      <span className="text-xs text-foreground-muted">{t('turnOff.label')}</span>
      <Select
        data-testid={testId}
        aria-label={t('turnOff.label')}
        wrapperClassName="relative w-auto min-w-40"
        disabled={disabled}
        value={mode}
        onChange={(e) => {
          const next = MODES.find((m) => m === e.target.value)
          if (next !== undefined && next !== mode) onChange(drafted(next, seconds))
        }}
        options={offered.map((m) => ({ value: m, label: t(`turnOff.${m}`) }))}
      />
      {mode !== 'never' && variable !== null && (
        <span className="text-xs text-foreground" data-testid={`${testId}-variable`}>
          {`{${variable}}`}
        </span>
      )}
      {mode !== 'never' && variable === null && (
        <DurationInput
          value={seconds}
          min={MIN_SECONDS}
          max={maxSeconds}
          aria-label={t('turnOff.duration')}
          disabled={disabled}
          testIdPrefix={`${testId}-for`}
          className="flex-wrap"
          onChange={(next) => {
            if (next !== seconds && next >= MIN_SECONDS && next <= maxSeconds)
              onChange(drafted(mode, next))
          }}
        />
      )}
      {mode !== 'never' && (
        <InfoHint side="top">
          {mode === 'time'
            ? t('turnOff.timeHint')
            : t('turnOff.areaHint', {
                max: formatSeconds(maxSeconds),
                unread: formatSeconds(AREA_UNREAD_LIMIT_MS / 1000),
              })}
        </InfoHint>
      )}
    </div>
  )
}

/** What a row says after "Turn on ...": when it goes off again; null when it does not. */
export function useTurnOffWords(): (value: OnForSpec | undefined) => string | null {
  const { t } = useTranslation()
  return (value) => {
    if (value === undefined) return null
    const variable = variableOf(value)
    const time = variable === null ? formatSeconds(onForCeilingSeconds(value)) : `{${variable}}`
    return t(value.whenAreaEmpty === true ? 'turnOff.afterArea' : 'turnOff.after', { time })
  }
}
