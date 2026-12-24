/**
 * use-landing-target — the landing target an app link carries (`day:YYYY-MM-DD` / `event:<id>`, planning#1440), as the
 * `target` launch param. It is applied once per params object: the host (API 25) hands a NEW object at every open, equal
 * params included, so a repeated link or widget tap navigates again, while a re-render of the same open does not. An unreadable target is
 * logged and ignored; an event target waits for the hub's answer and for the events of the window, and is judged by
 * them (an event outside the loaded window is logged, never invented).
 */
import { logger, useKitLaunchParams } from '@dominevo/viewer-kit'
import { useEffect, useRef } from 'react'
import type { AnswerState } from './calendar-answers.js'
import { startOfDay } from './calendar-dates.js'
import { eventLocalSpan } from './calendar-layout.js'
import { findTargetEvent, parseCalendarTarget } from './calendar-target.js'
import type { CalendarEvent } from './calendar-types.js'

export interface LandingTargetDeps {
  readonly events: readonly CalendarEvent[] | undefined
  readonly answers: AnswerState
  readonly goTo: (dayMs: number) => void
  readonly requestEvent: (event: CalendarEvent) => void
  /**
   * Where "applied for these params" is kept. The Calendar section is unmounted while another section shows, so the
   * mark lives above the sections: coming back to the Calendar must not apply the same launch again.
   */
  readonly applied?: LandingApplied
  /** `false` for a screen that does not answer launch targets (the Agenda). */
  readonly enabled?: boolean
}

/** The launch params object a target was last applied for. */
export interface LandingApplied {
  current: object | null
}

export function useLandingTarget({ events, answers, goTo, requestEvent, applied, enabled = true }: LandingTargetDeps): void {
  const params = useKitLaunchParams()
  const rawTarget = params['target']
  const own = useRef<object | null>(null)
  const appliedFor = applied ?? own
  useEffect(() => {
    if (!enabled || rawTarget === undefined || appliedFor.current === params) return
    const target = parseCalendarTarget(rawTarget)
    if (target === null) {
      appliedFor.current = params
      logger.warn('calendar', 'landing target ignored: unreadable', { target: rawTarget })
    } else if (target.kind === 'day') {
      appliedFor.current = params
      goTo(target.dayMs)
    } else if (events !== undefined && answers !== 'pending') {
      appliedFor.current = params
      const event = findTargetEvent(events, target.eventId)
      if (answers === 'unavailable') {
        logger.warn('calendar', 'landing target opened read-only: the calendars or the session could not be checked', { target: rawTarget })
      }
      if (event === undefined) {
        logger.warn('calendar', 'landing target ignored: event not in the loaded window', { target: rawTarget })
      } else {
        goTo(startOfDay(eventLocalSpan(event).startMs))
        requestEvent(event)
      }
    }
  }, [params, rawTarget, events, answers, goTo, requestEvent, appliedFor, enabled])
}
