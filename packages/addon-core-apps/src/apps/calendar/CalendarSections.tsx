/**
 * CalendarSections — the root of the app's stack: the bottom bar and its sections (planning#1575). On a phone:
 * Calendar, Agenda, Calendars, Notifications. A wide window keeps the calendars in the panel beside the grid, so it has
 * three; a hub that answered it has no notification rules for the calendars has no Notifications section.
 *
 * The bar is the kit's `AppSections`, unchanged. It is mounted again under a new key whenever the app asks for a
 * section (`calendar-sections-context`): the host's Back, a launch target, a window that became wide on "Calendars".
 */
import React, { useEffect, useMemo } from 'react'
import { AppSections, type KitAppSection } from '@dominevo/viewer-kit'
import { useKitWideDetailLayout } from './kit-parts.js'
import { CalendarScreen } from './CalendarScreen.js'
import { CalendarsScreen } from './CalendarsScreen.js'
import { NotificationsScreen } from './NotificationsScreen.js'
import { useCalendarNotify } from './calendar-notify-context.js'
import { useCalendarSections } from './calendar-sections-context.js'
import { isSectionId, sectionIds, sectionsStateKey, shownSection, type CalendarSectionId } from './calendar-sections.js'
import { useCalendarText } from './use-calendar-text.js'

type SectionParts = Omit<KitAppSection, 'id'>

export function CalendarSections(): React.JSX.Element {
  const t = useCalendarText()
  const wide = useKitWideDetailLayout()
  const notify = useCalendarNotify()
  const { active, initial, request, open, noteActive } = useCalendarSections()
  const ids = useMemo(() => sectionIds({ wide, notifyAbsent: notify.read === 'absent' }), [wide, notify.read])
  const shown = shownSection(active, ids)
  // The section the person was on is gone (the window became wide on "Calendars"): show the first one.
  useEffect(() => {
    if (shown !== active) open(shown)
  }, [shown, active, open])

  const parts: Readonly<Record<CalendarSectionId, SectionParts>> = {
    calendar: { label: t('v2.calendarApp.title'), icon: 'calendar', render: () => <CalendarScreen mode="calendar" /> },
    agenda: { label: t('v2.calendarApp.view.agenda'), icon: 'list', render: () => <CalendarScreen mode="agenda" /> },
    calendars: { label: t('v2.calendarApp.calendars'), icon: 'layers', render: () => <CalendarsScreen /> },
    notify: { label: t('v2.calendarApp.notify.title'), icon: 'bell', render: () => <NotificationsScreen /> },
  }
  const stateKey = sectionsStateKey(request)
  return (
    <AppSections
      key={stateKey}
      stateKey={stateKey}
      initial={shownSection(initial, ids)}
      sections={ids.map((id) => ({ id, ...parts[id] }))}
      onChange={(id) => {
        if (isSectionId(id)) noteActive(id)
      }}
    />
  )
}
