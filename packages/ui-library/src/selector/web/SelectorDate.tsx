import { ChevronLeft, ChevronRight } from 'lucide-react'
import { type JSX, type KeyboardEvent, useMemo, useState } from 'react'
import { cn } from '../../lib/cn'
import { Button } from '../../primitives/button'
import { Input } from '../../primitives/input'
import {
  clampToBounds,
  formatDateInputValue,
  formatDateTimeInputValue,
  isDayEnabled,
  isMonthEnabled,
  isWithinBounds,
  isSameDay,
  monthGrid,
  parseDateInputValue,
  parseDateTimeInputValue,
  shiftMonth,
  startOfDay,
  withTime,
} from '../core/selector-date'
import type { SelectorDateBounds } from '../core/selector-date'
import type { SelectorPresentation } from '../core/selector-types'
import type { SelectorDateLabels } from './selector-labels'

export interface SelectorDateProps extends SelectorDateBounds {
  readonly kind: 'date' | 'datetime'
  readonly value: number | null
  /** `date`: a day tap commits. `datetime`: Done commits the composed instant. */
  readonly onChange: (epochMs: number | null) => void
  /** Close the surface after a commit. */
  readonly onDone: () => void
  readonly allowAll: boolean
  readonly locale: string | undefined
  readonly presentation: SelectorPresentation
  readonly labels: SelectorDateLabels
  readonly doneLabel: string
  readonly label: string
}

const WEEK_START = 1
const MONTHS = Array.from({ length: 12 }, (_, i) => i)
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => (WEEK_START + i) % 7)
const MAX_HOUR = 23
const MAX_MINUTE = 59

function clampInt(raw: string, max: number): number {
  const n = Number.parseInt(raw, 10)
  return Number.isNaN(n) ? 0 : Math.min(max, Math.max(0, n))
}

/** Months first, then days: the date jump shared by `kind="date"` and `kind="datetime"`. */
export function SelectorDate(props: SelectorDateProps): JSX.Element {
  const { kind, value, locale, labels, presentation } = props
  const bounds: SelectorDateBounds = {
    ...(props.minMs !== undefined ? { minMs: props.minMs } : {}),
    ...(props.maxMs !== undefined ? { maxMs: props.maxMs } : {}),
  }
  const compact = presentation === 'sheet'
  const base = useMemo(
    () => clampToBounds(value ?? Date.now(), bounds),
    [value, props.minMs, props.maxMs],
  )
  const [view, setView] = useState<'months' | 'days'>('months')
  const [ym, setYm] = useState({
    year: new Date(base).getFullYear(),
    month: new Date(base).getMonth(),
  })
  const [draft, setDraft] = useState(base)
  const [hours, setHours] = useState(new Date(base).getHours())
  const [minutes, setMinutes] = useState(new Date(base).getMinutes())

  const monthName = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'short' }), [locale])
  const monthLong = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'long' }), [locale])
  const weekday = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'narrow' }), [locale])
  const grid = useMemo(
    () => monthGrid(ym.year, ym.month, bounds, WEEK_START),
    [ym, props.minMs, props.maxMs],
  )

  const cell = cn(
    'flex items-center justify-center rounded-md text-body focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
    compact ? 'min-h-11' : 'min-h-9',
  )
  const idle =
    'text-foreground hover:bg-surface-hover disabled:cursor-not-allowed disabled:text-foreground-disabled disabled:hover:bg-transparent'
  const chosen = 'bg-primary text-primary-foreground'

  // Keyboard entry: ISO text (`YYYY-MM-DD`, with `HH:mm` for a datetime), committed on Enter.
  const [typed, setTyped] = useState(() =>
    value === null
      ? ''
      : kind === 'date'
        ? formatDateInputValue(value)
        : formatDateTimeInputValue(value),
  )
  const [typedInvalid, setTypedInvalid] = useState(false)
  const commitTyped = (): void => {
    const parsed = kind === 'date' ? parseDateInputValue(typed) : parseDateTimeInputValue(typed)
    const allowed =
      parsed !== null &&
      (kind === 'date' ? isDayEnabled(parsed, bounds) : isWithinBounds(parsed, bounds))
    if (parsed === null || !allowed) {
      setTypedInvalid(true)
      return
    }
    props.onChange(parsed)
    props.onDone()
  }
  const onTypedKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    commitTyped()
  }
  const typedEntry = (
    <Input
      type="text"
      inputMode="numeric"
      data-testid="selector-typed"
      aria-label={kind === 'date' ? labels.typeDate : labels.typeDateTime}
      aria-invalid={typedInvalid}
      placeholder={kind === 'date' ? 'YYYY-MM-DD' : 'YYYY-MM-DD HH:mm'}
      value={typed}
      onChange={(e) => {
        setTyped(e.target.value)
        setTypedInvalid(false)
      }}
      onKeyDown={onTypedKey}
    />
  )

  const pickDay = (dayMs: number): void => {
    if (kind === 'date') {
      props.onChange(startOfDay(dayMs))
      props.onDone()
      return
    }
    setDraft(dayMs)
  }

  const stepYear = (by: number): void => setYm((cur) => ({ ...cur, year: cur.year + by }))
  const yearHasMonth = (year: number): boolean =>
    MONTHS.some((m) => isMonthEnabled(year, m, bounds))
  const stepMonth = (by: number): void => setYm((cur) => shiftMonth(cur.year, cur.month, by))

  const nav = (
    title: string,
    onBack: (() => void) | null,
    prev: () => void,
    next: () => void,
    canPrev: boolean,
    canNext: boolean,
  ): JSX.Element => (
    <div className="flex items-center gap-1">
      {onBack !== null && (
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          {labels.back}
        </Button>
      )}
      <span className="min-w-0 flex-1 truncate px-1 text-sm font-medium text-foreground">
        {title}
      </span>
      <Button
        variant="unstyled"
        type="button"
        aria-label={labels.previous}
        disabled={!canPrev}
        onClick={prev}
        className={cn('w-9', cell, idle)}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <Button
        variant="unstyled"
        type="button"
        aria-label={labels.next}
        disabled={!canNext}
        onClick={next}
        className={cn('w-9', cell, idle)}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  )

  const allDates = props.allowAll && (
    <Button
      variant="unstyled"
      type="button"
      data-testid="selector-all-dates"
      aria-pressed={value === null}
      onClick={() => {
        props.onChange(null)
        props.onDone()
      }}
      className={cn(
        'w-full px-2 text-left',
        cell,
        value === null ? 'font-medium text-primary-text' : idle,
      )}
    >
      {labels.allDates}
    </Button>
  )

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {typedEntry}
      {allDates}
      {view === 'months' ? (
        <>
          {nav(
            String(ym.year),
            null,
            () => stepYear(-1),
            () => stepYear(1),
            yearHasMonth(ym.year - 1),
            yearHasMonth(ym.year + 1),
          )}
          <div role="grid" aria-label={props.label} className="grid grid-cols-3 gap-1">
            {MONTHS.map((m) => {
              const selected =
                value !== null &&
                new Date(value).getFullYear() === ym.year &&
                new Date(value).getMonth() === m
              return (
                <div key={m} role="row" className="contents">
                  <Button
                    variant="unstyled"
                    type="button"
                    role="gridcell"
                    aria-selected={selected}
                    disabled={!isMonthEnabled(ym.year, m, bounds)}
                    onClick={() => {
                      setYm({ year: ym.year, month: m })
                      setView('days')
                    }}
                    className={cn(cell, selected ? chosen : idle)}
                  >
                    {monthName.format(new Date(ym.year, m, 1))}
                  </Button>
                </div>
              )
            })}
          </div>
        </>
      ) : (
        <>
          {nav(
            `${monthLong.format(new Date(ym.year, ym.month, 1))} ${String(ym.year)}`,
            () => setView('months'),
            () => stepMonth(-1),
            () => stepMonth(1),
            isMonthEnabled(
              shiftMonth(ym.year, ym.month, -1).year,
              shiftMonth(ym.year, ym.month, -1).month,
              bounds,
            ),
            isMonthEnabled(
              shiftMonth(ym.year, ym.month, 1).year,
              shiftMonth(ym.year, ym.month, 1).month,
              bounds,
            ),
          )}
          <div role="grid" aria-label={props.label} className="flex flex-col gap-1">
            <div role="row" className="grid grid-cols-7 gap-1">
              {WEEKDAYS.map((d) => (
                <span
                  key={d}
                  role="columnheader"
                  className="text-center text-caption uppercase text-foreground-subtle"
                >
                  {weekday.format(new Date(2024, 0, 7 + d))}
                </span>
              ))}
            </div>
            {grid.map((week) => (
              <div key={week[0]?.ms} role="row" className="grid grid-cols-7 gap-1">
                {week.map((day) =>
                  day.inMonth ? (
                    <Button
                      variant="unstyled"
                      key={day.ms}
                      type="button"
                      role="gridcell"
                      disabled={!day.enabled}
                      aria-selected={
                        kind === 'date'
                          ? value !== null && isSameDay(value, day.ms)
                          : isSameDay(draft, day.ms)
                      }
                      onClick={() => pickDay(day.ms)}
                      className={cn(
                        cell,
                        (
                          kind === 'date'
                            ? value !== null && isSameDay(value, day.ms)
                            : isSameDay(draft, day.ms)
                        )
                          ? chosen
                          : idle,
                      )}
                    >
                      {day.day}
                    </Button>
                  ) : (
                    <span key={day.ms} role="gridcell" aria-hidden="true" />
                  ),
                )}
              </div>
            ))}
          </div>
          {kind === 'datetime' && (
            <div className="flex items-center gap-2 pt-1">
              {/* ui-check-ok: the hour of one instant on a clock, not a duration */}
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_HOUR}
                aria-label={labels.hour}
                value={hours}
                onChange={(e) => setHours(clampInt(e.target.value, MAX_HOUR))}
                className="w-16 rounded-md border border-border-subtle bg-surface px-2 py-1 text-body text-foreground"
              />
              <span className="text-foreground-muted">:</span>
              {/* ui-check-ok: the minute of one instant on a clock, not a duration */}
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_MINUTE}
                aria-label={labels.minute}
                value={minutes}
                onChange={(e) => setMinutes(clampInt(e.target.value, MAX_MINUTE))}
                className="w-16 rounded-md border border-border-subtle bg-surface px-2 py-1 text-body text-foreground"
              />
              <span className="flex-1" />
              <Button
                type="button"
                size="sm"
                data-testid="selector-done"
                onClick={() => {
                  props.onChange(withTime(draft, hours, minutes))
                  props.onDone()
                }}
              >
                {props.doneLabel}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
