/**
 * The parts of the alarm's sensor table that only a LOCK has (D1296): the
 * line that says what happens to the locks while armed, the interval under a
 * lock's name, and what the state cell says after a lock that did not lock.
 * What is known and what is written is decided in `alarm-lock-row.ts`.
 */
import {
  formatLocaleDateTime,
  formatLocaleTime,
  Select,
  useDeviceLabelById,
} from '@dominevo/ui-library'
import type { BadgeVariant, UiTextFn } from '@dominevo/ui-library'
import type { NcAlarmLockFailReason } from '@dominevo/types'
import { Loader2 } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { adminUiText } from '../../i18n/ui-text-bridge'
import {
  type AlarmControlWrite,
  type AlarmLockFacts,
  type AlarmLockFailure,
  relockChoices,
} from './alarm-lock-row'
import type { AlarmSensorCell } from './alarm-sensor-table-model'

const DAY_MS = 86_400_000
const HOUR_MIN = 60
/** The Select's value for "never": its options are strings. */
const NEVER = 'never'

interface AlarmLocksHintProps {
  readonly locks: ReadonlyMap<number, AlarmLockFacts>
}

/** What is done to the locks and what that costs, once above the table that has their intervals. */
export function AlarmLocksHint({ locks }: AlarmLocksHintProps): ReactElement | null {
  const { t } = useTranslation()
  if (![...locks.values()].some((l) => l.kept)) return null
  return (
    <div className="text-caption text-foreground-subtle" data-testid="alarm-locks-hint">
      <p>{t('system.alarmSensorTable.locksHint')}</p>
      <p>{t('system.alarmSensorTable.relockIgnored')}</p>
    </div>
  )
}

function relockLabel(minutes: number | null, text: UiTextFn): string {
  if (minutes === null) return text('system.alarmSensorTable.relockNever', 'never')
  if (minutes % HOUR_MIN !== 0) {
    return text('system.alarmSensorTable.relockMinutes', '{{minutes}} min', { minutes })
  }
  return text(
    'system.alarmSensorTable.relockHours',
    { one: '{{count}} hour', other: '{{count}} hours' },
    { count: minutes / HOUR_MIN },
  )
}

export interface AlarmRelockSelectProps {
  readonly deviceId: number
  readonly storedName: string
  readonly minutes: number | null
  readonly onPick: (minutes: number | null) => void
  readonly write: AlarmControlWrite
  readonly disabled: boolean
}

export function AlarmRelockSelect(props: AlarmRelockSelectProps): ReactElement {
  const { t } = useTranslation()
  const name = useDeviceLabelById(props.deviceId, 'compact', props.storedName)
  return (
    <span className="mt-1 flex flex-col items-start gap-1 text-caption text-foreground-subtle sm:flex-row sm:items-center sm:gap-1.5">
      <span className="sm:hidden">{t('system.alarmSensorTable.relockEveryShort')}</span>
      <span className="hidden sm:inline">{t('system.alarmSensorTable.relockEvery')}</span>
      <span className="inline-flex items-center gap-1">
        <Select
          options={relockChoices(props.minutes).map((m) => ({
            value: m === null ? NEVER : String(m),
            label: relockLabel(m, adminUiText),
          }))}
          value={props.minutes === null ? NEVER : String(props.minutes)}
          // save-discard: one per-device choice applied at once, like the switches of the same row
          onChange={(e) => {
            const next = e.target.value === NEVER ? null : Number(e.target.value)
            if (next !== props.minutes) props.onPick(next)
          }}
          disabled={props.disabled}
          aria-label={t('system.alarmSensorTable.relockEveryOf', { name })}
          aria-busy={props.write === 'busy' ? true : undefined}
          data-testid="alarm-relock"
          wrapperClassName="w-24"
          className={props.write === 'waiting' ? 'opacity-50' : undefined}
        />
        {props.write === 'busy' ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
      </span>
    </span>
  )
}

/** A state cell as drawn: the badge and the line under it. */
export interface AlarmStateShown {
  readonly variant: BadgeVariant
  readonly words: { readonly word: string; readonly note: string | null }
}

function reasonWord(reason: NcAlarmLockFailReason, text: UiTextFn): string {
  switch (reason) {
    case 'jammed':
      return text('system.alarmSensorTable.lockFailJammed', 'jammed')
    case 'not-locked':
      return text('system.alarmSensorTable.lockFailNotLocked', 'still unlocked')
    case 'no-answer':
      return text('system.alarmSensorTable.lockFailNoAnswer', 'no answer')
    case 'command-failed':
      return text('system.alarmSensorTable.lockFailCommand', 'command failed')
  }
}

/** The time alone while it names one moment (the last 24 hours), with the day after that. */
function failureTime(at: number, nowMs: number): string {
  const time = { hour: '2-digit', minute: '2-digit' } as const
  return nowMs - at < DAY_MS
    ? formatLocaleTime(at, time)
    : formatLocaleDateTime(at, { day: 'numeric', month: 'short', ...time })
}

/**
 * The state cell of a lock whose last command did not lock it. While it does
 * not read locked, that is the news; once it does (or its state is not known
 * yet), the cell keeps what it reads and the failure is the note.
 */
export function lockStateWords(
  cell: AlarmSensorCell,
  read: AlarmStateShown,
  failure: AlarmLockFailure,
  nowMs: number,
  text: UiTextFn,
): AlarmStateShown {
  const word = text('system.alarmSensorTable.lockFailed', 'Did not lock')
  const why = `${reasonWord(failure.reason, text)}, ${failureTime(failure.at, nowMs)}`
  const notes = (first: string): string =>
    [first, read.words.note].filter((n) => n !== null).join(' · ')
  if (cell.kind === 'open' || cell.kind === 'unknown') {
    return { variant: 'warning', words: { word, note: notes(why) } }
  }
  return { variant: read.variant, words: { word: read.words.word, note: notes(`${word}: ${why}`) } }
}
