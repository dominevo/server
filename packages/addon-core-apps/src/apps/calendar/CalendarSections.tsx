/**
 * CalendarSections — the root of the app's stack: the bottom bar and its sections (planning#1575). On a phone:
 * Calendar, Agenda, Calendars, Notifications and, for a person who may read it, Weather. A wide window keeps the
 * calendars in the panel beside the grid, so it has one less; a hub that answered it has no notification rules for the
 * calendars has no Notifications section.
 *
 * The bar is the kit's `AppSections`, unchanged. It is mounted again under a new key whenever the app asks for a
 * section (`calendar-sections-context`): the host's Back, a day link, a window that became wide on "Calendars".
 */
import React, { useEffect, useLayoutEffect, useMemo } from 'react'
import { AppSections, useKitLaunchParams, type KitAppSection } from '@dominevo/viewer-kit'
import { MAX_SECTIONS, useKitWideDetailLayout } from './kit-parts.js'
import { CalendarScreen } from './CalendarScreen.js'
import { CalendarsScreen } from './CalendarsScreen.js'
import { NotificationsScreen } from './NotificationsScreen.js'
import { useCalendarDay } from './calendar-day-context.js'
import { useCalendarNotify } from './calendar-notify-context.js'
import { useCalendarSections } from './calendar-sections-context.js'
import { parseCalendarTarget } from './calendar-target.js'
import { sectionIds, shownSection, type CalendarSectionId } from './calendar-sections.js'
import { useCalendarText } from './use-calendar-text.js'
import { useWeather } from './weather-context.js'
import { WeatherScreen } from './WeatherScreen.js'

type SectionParts = Omit<KitAppSection, 'id' | 'render'> & { readonly page: React.JSX.Element }

interface SectionFrameProps {
  readonly id: CalendarSectionId
  readonly children: React.ReactNode
}

/**
 * One section as the bar mounts it. It tells the app it is the one showing, whatever made the kit show it (a press, a
 * section the kit restored, a fallback). It is keyed by its id where it is rendered: the kit draws every section in one
 * slot, and the Calendar and the Agenda are the same component, so without a key React would hand one's state (an open
 * sheet, a tap still waiting for the hub) to the other.
 */
function SectionFrame({ id, children }: SectionFrameProps): React.JSX.Element {
  const { noteActive } = useCalendarSections()
  // Before any effect of the section itself: an effect in it may already ask the app for another section.
  useLayoutEffect(() => noteActive(id), [id, noteActive])
  return <>{children}</>
}

export function CalendarSections(): React.JSX.Element | null {
  const t = useCalendarText()
  const wide = useKitWideDetailLayout()
  const notify = useCalendarNotify()
  const { active, initial, stateKey, open } = useCalendarSections()
  const { offered: weatherOffered, choosePlace } = useWeather()
  const ids = useMemo(
    () =>
      sectionIds({
        wide,
        notifyAbsent: notify.read === 'absent',
        weatherOffered,
        max: MAX_SECTIONS,
      }),
    [wide, notify.read, weatherOffered],
  )
  const shown = shownSection(active, ids)
  // The section the person was on is gone (the window became wide on "Calendars"): show the first one.
  useEffect(() => {
    if (shown !== active) open(shown)
  }, [shown, active, open])
  // A weather link is answered here, by the section itself, and waits until the hub says there is weather to show. Any
  // other link that has not been answered yet, while a section that cannot answer it is showing: the Calendar answers it.
  const params = useKitLaunchParams()
  const { landingApplied } = useCalendarDay()
  useEffect(() => {
    if (params['target'] === undefined || landingApplied.current === params) return
    const target = parseCalendarTarget(params['target'])
    if (target?.kind === 'weather') {
      if (!weatherOffered) return
      landingApplied.current = params
      choosePlace(target.placeId)
      open('weather')
      return
    }
    if (active === 'calendars' || active === 'notify' || active === 'weather') open('calendar')
  }, [params, active, open, landingApplied, weatherOffered, choosePlace])

  const parts: Readonly<Record<CalendarSectionId, SectionParts>> = {
    calendar: {
      label: t('v2.calendarApp.title'),
      icon: 'calendar',
      page: <CalendarScreen mode="calendar" />,
    },
    agenda: {
      label: t('v2.calendarApp.view.agenda'),
      icon: 'list',
      page: <CalendarScreen mode="agenda" />,
    },
    calendars: { label: t('v2.calendarApp.calendars'), icon: 'layers', page: <CalendarsScreen /> },
    notify: {
      label: t('v2.calendarApp.notify.title'),
      icon: 'bell',
      page: <NotificationsScreen />,
    },
    weather: {
      label: t('v2.calendarApp.weather.title'),
      icon: 'cloud-sun',
      page: <WeatherScreen />,
    },
  }
  // Whose bar this is has not been read yet (one turn of the device store).
  if (stateKey === null) return null
  return (
    <AppSections
      key={stateKey}
      stateKey={stateKey}
      initial={shownSection(initial, ids)}
      sections={ids.map((id) => ({
        id,
        label: parts[id].label,
        icon: parts[id].icon,
        render: () => (
          <SectionFrame key={id} id={id}>
            {parts[id].page}
          </SectionFrame>
        ),
      }))}
    />
  )
}
