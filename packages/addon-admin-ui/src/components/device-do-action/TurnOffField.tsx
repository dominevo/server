/**
 * The "Turn off" row of a "Turn on" action: never, after a time, when the area that started
 * it is empty (D1315), or when the two-state reading that started it ends (D1353). One row for every place that picks an action: the links, the automations,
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
import {
  DEFAULT_ON_FOR_SECONDS,
  type SourceEndWords,
  turnOffVariable,
  turnOffWords,
} from './turn-off'

const MIN_SECONDS = 1

const MODES = ['never', 'time', 'area', 'source'] as const
type TurnOffMode = (typeof MODES)[number]

function modeOf(value: OnForSpec | undefined): TurnOffMode {
  if (value === undefined) return 'never'
  if (value.whenSourceEnds === true) return 'source'
  return value.whenAreaEmpty === true ? 'area' : 'time'
}

function draftOf(mode: TurnOffMode, seconds: number): OnForSpec | undefined {
  switch (mode) {
    case 'never':
      return undefined
    case 'time':
      return { seconds }
    case 'area':
      return { seconds, whenAreaEmpty: true }
    case 'source':
      return { seconds, whenSourceEnds: true }
  }
}

export interface TurnOffFieldProps {
  readonly value: OnForSpec | undefined
  /** An area of a camera starts it, so "when the area is empty" has a meaning. */
  readonly byArea: boolean
  /**
   * A two-state reading starts it, so "when it ends" has a meaning: how that end is said.
   * Null or absent: something else starts it, and the choice is not offered.
   */
  readonly bySource?: SourceEndWords | null
  /** The most the device may be left on for; one day when absent. */
  readonly maxSeconds?: number
  readonly disabled?: boolean
  readonly testId: string
  readonly onChange: (next: OnForSpec | undefined) => void
}

export function TurnOffField({
  value,
  byArea,
  bySource = null,
  maxSeconds = ON_FOR_MAX_SECONDS,
  disabled = false,
  testId,
  onChange,
}: TurnOffFieldProps): ReactNode {
  const { t } = useTranslation()
  const mode = modeOf(value)
  const variable = turnOffVariable(value)
  const seconds =
    value === undefined || variable !== null
      ? Math.min(DEFAULT_ON_FOR_SECONDS, maxSeconds)
      : onForCeilingSeconds(value)
  // a choice that is stored stays listed, so the row never shows another one than the link has
  const offered = MODES.filter(
    (m) =>
      (m !== 'area' || byArea || mode === 'area') &&
      (m !== 'source' || bySource !== null || mode === 'source'),
  )
  const labelOf = (m: TurnOffMode): string =>
    m === 'source' ? t(`turnOff.source.${bySource ?? 'other'}`) : t(`turnOff.${m}`)
  const limits = {
    max: formatSeconds(maxSeconds),
    unread: formatSeconds(AREA_UNREAD_LIMIT_MS / 1000),
  }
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
          if (next !== undefined && next !== mode) onChange(draftOf(next, seconds))
        }}
        options={offered.map((m) => ({ value: m, label: labelOf(m) }))}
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
              onChange(draftOf(mode, next))
          }}
        />
      )}
      {mode !== 'never' && (
        <InfoHint side="top">
          {mode === 'time'
            ? t('turnOff.timeHint')
            : t(mode === 'source' ? 'turnOff.sourceHint' : 'turnOff.areaHint', limits)}
        </InfoHint>
      )}
    </div>
  )
}

/** {@link turnOffWords} in the language of the page. */
export function useTurnOffWords(): (
  value: OnForSpec | undefined,
  source?: SourceEndWords | null,
) => string | null {
  const { t } = useTranslation()
  return (value, source = null) => turnOffWords(t, value, source)
}
