/**
 * use-landing-target — the landing target an app link carries (`day:YYYY-MM-DD` / `event:<id>`, planning#1440), as the
 * `target` launch param. It is applied once per params object: the host (API 25) hands a NEW object at every open, equal
 * params included, so a repeated link or widget tap navigates again, while a re-render of the same open does not.
 *
 * The section that is showing answers it (the Calendar or the Agenda; from another section the Calendar is opened
 * first, `CalendarSections`). A `weather:` target is not answered here: the bar opens the Weather section itself. An unreadable target is logged and ignored. An event target waits for the hub's answer
 * and for the events on screen; an event that is not among them is looked up over the days ahead (the agenda's window
 * from today), and one that is not there either is told to the person (`onMissing`), never invented.
 */
import { logger, useKitLaunchParams } from '@dominevo/viewer-kit'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnswerState } from './calendar-answers.js'
import { agendaRange, fetchWindow } from './calendar-nav.js'
import { findTargetEvent, parseCalendarTarget } from './calendar-target.js'
import type { CalendarEvent } from './calendar-types.js'
import { useCalendarEventLookup } from './use-calendar-data.js'

export interface LandingTargetDeps {
  /** The events the screen has loaded. */
  readonly events: readonly CalendarEvent[] | undefined
  readonly answers: AnswerState
  readonly todayMs: number
  readonly onDay: (dayMs: number) => void
  readonly onEvent: (event: CalendarEvent) => void
  /** The event is neither on screen nor in the days ahead, or the days ahead could not be read. */
  readonly onMissing: () => void
  /**
   * Where "applied for these params" is kept. A section is unmounted while another shows, so the mark lives above the
   * sections: coming back to a section must not apply the same launch again.
   */
  readonly applied?: LandingApplied
}

/** The launch params object a target was last applied for. */
export interface LandingApplied {
  current: object | null
}

/** An event the loaded events do not hold, and the launch that asked for it. */
interface Sought {
  readonly eventId: string
  readonly params: object
}

export function useLandingTarget({ events, answers, todayMs, onDay, onEvent, onMissing, applied }: LandingTargetDeps): void {
  const params = useKitLaunchParams()
  const rawTarget = params['target']
  const own = useRef<object | null>(null)
  const appliedFor = applied ?? own
  const [sought, setSought] = useState<Sought | null>(null)
  const seeking = sought !== null && sought.params === params ? sought : null
  const lookupWindow = useMemo(() => (seeking === null ? null : fetchWindow(agendaRange(todayMs))), [seeking, todayMs])
  const lookup = useCalendarEventLookup(lookupWindow)

  useEffect(() => {
    if (rawTarget === undefined || appliedFor.current === params) return
    const target = parseCalendarTarget(rawTarget)
    if (target === null) {
      appliedFor.current = params
      logger.warn('calendar', 'landing target ignored: unreadable', { target: rawTarget })
    } else if (target.kind === 'weather') {
      // `CalendarSections` answers it, once the hub says there is weather to show.
      return
    } else if (target.kind === 'day') {
      appliedFor.current = params
      onDay(target.dayMs)
    } else if (events !== undefined && answers !== 'pending') {
      if (answers === 'unavailable') {
        logger.warn('calendar', 'landing target opened read-only: the calendars or the session could not be checked', { target: rawTarget })
      }
      const event = findTargetEvent(events, target.eventId)
      if (event !== undefined) {
        appliedFor.current = params
        onEvent(event)
      } else if (seeking === null) {
        setSought({ eventId: target.eventId, params })
      } else if (lookup.data !== undefined || lookup.isError) {
        appliedFor.current = params
        setSought(null)
        const found = lookup.data === undefined ? undefined : findTargetEvent(lookup.data, target.eventId)
        if (found !== undefined) {
          onEvent(found)
        } else {
          logger.warn('calendar', lookup.data === undefined ? 'landing target not opened: the days ahead could not be read' : 'landing target not opened: event not in the days ahead', { target: rawTarget })
          onMissing()
        }
      }
    }
  }, [params, rawTarget, events, answers, onDay, onEvent, onMissing, appliedFor, seeking, lookup.data, lookup.isError])
}
