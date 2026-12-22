/**
 * use-calendar-colors — the theme colour of each calendar: the person's choice on this device, else the token nearest to
 * the hub's stamp (`calendar-palette`). A calendar the list does not know (an event of a switched-off calendar) reads as
 * the primary token.
 */
import { useKitTheme } from '@dominevo/viewer-kit'
import { useCallback } from 'react'
import { slotColor, slotFor } from './calendar-palette.js'
import type { CalendarPrefs } from './calendar-prefs.js'
import { KIT_THEME } from './kit-parts.js'
import type { CalendarEntry } from './calendar-types.js'

export function useCalendarColors(calendars: readonly CalendarEntry[], prefs: CalendarPrefs): (calendarId: string) => string {
  const { colors } = useKitTheme()
  return useCallback(
    (calendarId: string) => {
      const calendar = calendars.find((entry) => entry.id === calendarId)
      if (calendar === undefined) return colors.primary
      return slotColor(slotFor(calendar.color, prefs.calendars[calendarId]?.slot, KIT_THEME.dark), colors)
    },
    [calendars, prefs, colors],
  )
}
