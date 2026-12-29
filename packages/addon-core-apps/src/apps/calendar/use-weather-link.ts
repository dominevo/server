/**
 * use-weather-link — answers a `weather:<placeId>` link (planning#1733): the bar opens the Weather section on that place.
 *
 * The link waits until the hub says whether there is weather to show. It does not wait for ever: it is dropped when the
 * hub says there is none, and when the person goes to another section themselves, because opening the Weather page then
 * would take them away from what they chose. A link that is dropped, replaced by another one or still waiting when the
 * app closes is logged, once.
 */
import { logger, useKitLaunchParams } from '@dominevo/viewer-kit'
import { useEffect, useRef } from 'react'
import { useCalendarDay } from './calendar-day-context.js'
import { useCalendarSections } from './calendar-sections-context.js'
import { parseCalendarTarget } from './calendar-target.js'
import { useWeather } from './weather-context.js'

/** A link that is waiting, and how many times the person had changed section when it came. */
interface WaitingLink {
  readonly params: object
  readonly placeId: string
  readonly personMoves: number
}

function logUnanswered(link: WaitingLink, reason: string): void {
  logger.warn('calendar', `weather link not opened: ${reason}`, { placeId: link.placeId })
}

export function useWeatherLink(): void {
  const params = useKitLaunchParams()
  const { landingApplied } = useCalendarDay()
  const { open, personMoves } = useCalendarSections()
  const { offered, absent, choosePlace } = useWeather()
  const waiting = useRef<WaitingLink | null>(null)

  useEffect(() => {
    const replaced = waiting.current
    if (replaced !== null && replaced.params !== params) {
      waiting.current = null
      logUnanswered(replaced, 'another link came first')
    }
    if (landingApplied.current === params) return
    const target = parseCalendarTarget(params['target'])
    if (target?.kind !== 'weather') return
    const link = waiting.current ?? { params, placeId: target.placeId, personMoves }
    const settle = (): void => {
      waiting.current = null
      landingApplied.current = params
    }
    if (link.personMoves !== personMoves) {
      settle()
      logUnanswered(link, 'the person went to another section')
    } else if (absent) {
      settle()
      logUnanswered(link, 'the hub has no weather for this person')
    } else if (offered) {
      settle()
      choosePlace(target.placeId)
      open('weather', 'app')
    } else {
      waiting.current = link
    }
  }, [params, landingApplied, open, personMoves, offered, absent, choosePlace])

  useEffect(
    () => () => {
      const left = waiting.current
      waiting.current = null
      if (left !== null) logUnanswered(left, 'the app was closed before the hub answered')
    },
    [],
  )
}
