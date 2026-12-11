/**
 * "Stays in a state too long" (`sensorDwell` valueType, planning#1145) — the
 * open-too-long alert as one editor: which level is held, for how long, and
 * whether to say it again / tell when it ends.
 *
 * Edits a draft of `conditions.sensorDwell` only; the rule saves through the
 * dialog's Save / Discard like every other condition. Absent fields mean the
 * defaults (repeat OFF, no end follow-up): a rule opened and closed without a
 * touch round-trips byte-identically.
 */
import type { NcSensorDwell, NcSensorTransition } from '@dominevo/types'
import { sensorDwellMeaning, eventKindLabel, vocabTextFor } from '@dominevo/types'
import { DurationInput, Input, Select, Switch } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { parseSensorTransition } from './notification-rules.helpers'

/** What choosing a state first writes: raised, five minutes, no repeat, no end follow-up. */
export const NC_SENSOR_DWELL_DEFAULT: NcSensorDwell = {
  state: 'raised',
  afterSec: 300,
}
/** The repeat interval a freshly enabled repeat starts at. */
const REPEAT_DEFAULT_SEC = 600
const REPEAT_MIN_SEC = 60
const AFTER_MAX_SEC = 86_400

interface SensorDwellFieldProps {
  readonly value: NcSensorDwell | undefined
  readonly kinds: readonly string[]
  readonly onChange: (next: NcSensorDwell | undefined) => void
}

/** `value` with `repeatEverySec` / `maxRepeats` removed (the repeat switched off). */
function withoutRepeat(value: NcSensorDwell): NcSensorDwell {
  const { repeatEverySec: _every, maxRepeats: _max, ...rest } = value
  return rest
}

/** `value` with `notifyOnEnd` removed — absent, not `false`, is "off". */
function withoutEnd(value: NcSensorDwell): NcSensorDwell {
  const { notifyOnEnd: _end, ...rest } = value
  return rest
}

export function SensorDwellField({ value, kinds, onChange }: SensorDwellFieldProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language.startsWith('it') ? 'it' : 'en'
  const stateOptions = [
    {
      value: '',
      label: t('system.notificationSensorDwell.off', '— not set —'),
    },
    {
      value: 'raised',
      label: t('system.notificationSensorDwell.raised', 'Stays raised (open, wet, unlocked, on…)'),
    },
    {
      value: 'cleared',
      label: t(
        'system.notificationSensorDwell.cleared',
        'Stays cleared (closed, dry, locked, off…)',
      ),
    },
  ]
  const meanings = kinds.flatMap((kind) => {
    const meaning = sensorDwellMeaning(kind)
    if (meaning === undefined) return []
    const text = vocabTextFor(locale)
    return [
      t(
        'system.notificationSensorDwell.meaning',
        '{{kind}}: raised = {{raised}} · cleared = {{cleared}}',
        {
          kind: eventKindLabel(kind, locale),
          raised: text.text(meaning.raised),
          cleared: text.text(meaning.cleared),
          interpolation: { escapeValue: false },
        },
      ),
    ]
  })
  const pickState = (raw: string): void => {
    const state: NcSensorTransition | undefined = parseSensorTransition(raw)
    if (state === undefined) {
      onChange(undefined)
      return
    }
    onChange(value === undefined ? { ...NC_SENSOR_DWELL_DEFAULT, state } : { ...value, state })
  }
  return (
    <div className="space-y-2" data-testid="condition-sensor-dwell">
      <Select
        value={value?.state ?? ''}
        options={stateOptions}
        onChange={(e) => pickState(e.target.value)}
        aria-label={t('system.notificationSensorDwell.stateLabel', 'Which state')}
      />
      {value !== undefined && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-caption text-foreground-muted">
            <span>{t('system.notificationSensorDwell.longerThan', 'for longer than')}</span>
            <DurationInput
              value={value.afterSec}
              units={['hours', 'minutes']}
              min={REPEAT_MIN_SEC}
              max={AFTER_MAX_SEC}
              aria-label={t(
                'system.notificationSensorDwell.afterLabel',
                'Time before the first alert',
              )}
              testIdPrefix="sensor-dwell-after"
              onChange={(afterSec) => onChange({ ...value, afterSec })}
            />
          </div>
          <div className="text-caption text-foreground-muted">
            <Switch
              checked={value.repeatEverySec !== undefined}
              onCheckedChange={(on) =>
                onChange(
                  on ? { ...value, repeatEverySec: REPEAT_DEFAULT_SEC } : withoutRepeat(value),
                )
              }
              label={t('system.notificationSensorDwell.repeat', 'Say it again while it lasts')}
            />
          </div>
          {value.repeatEverySec !== undefined && (
            <div className="flex flex-wrap items-center gap-2 text-caption text-foreground-muted">
              <span>{t('system.notificationSensorDwell.every', 'every')}</span>
              <DurationInput
                value={value.repeatEverySec}
                units={['hours', 'minutes']}
                min={REPEAT_MIN_SEC}
                max={AFTER_MAX_SEC}
                aria-label={t('system.notificationSensorDwell.everyLabel', 'Time between repeats')}
                testIdPrefix="sensor-dwell-every"
                onChange={(repeatEverySec) => onChange({ ...value, repeatEverySec })}
              />
              <label className="flex items-center gap-1">
                {t('system.notificationSensorDwell.atMost', 'at most')}
                <Input
                  type="number"
                  min={1}
                  step={1}
                  className="w-16"
                  placeholder="∞"
                  value={value.maxRepeats === undefined ? '' : String(value.maxRepeats)}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    const { maxRepeats: _max, ...rest } = value
                    onChange(
                      e.target.value !== '' && Number.isInteger(n) && n >= 1
                        ? { ...rest, maxRepeats: n }
                        : rest,
                    )
                  }}
                />
                {t('system.notificationSensorDwell.times', 'times')}
              </label>
            </div>
          )}
          <div className="text-caption text-foreground-muted">
            <Switch
              checked={value.notifyOnEnd === true}
              onCheckedChange={(on) =>
                onChange(on ? { ...value, notifyOnEnd: true } : withoutEnd(value))
              }
              label={t('system.notificationSensorDwell.notifyOnEnd', 'Tell me when it ends')}
            />
          </div>
        </div>
      )}
      {meanings.length > 0 && (
        <ul className="text-caption text-foreground-subtle">
          {meanings.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
