/**
 * CalendarBlockedLine — the one line between the nav row and the body that says some shown calendars cannot be read, so
 * their events are missing and an empty view is not "nothing planned" (planning#1474). It is a button to where the list of
 * calendars is: the Calendars section on the phone, the Calendar section from the wide Agenda. On the wide Calendar the
 * list is already beside it and the line is plain text. It cannot be dismissed.
 */
import React from 'react'
import { useKitTheme } from '@dominevo/viewer-kit'
import { CalendarNoticeLine } from './CalendarNoticeLine.js'
import { blockedToneKey, type BlockedNotice } from './calendar-blocked.js'
import { useCalendarText } from './use-calendar-text.js'

const LINE_KEYS = {
  'sign-in-required': 'v2.calendarApp.blocked.lineSignIn',
  unreachable: 'v2.calendarApp.blocked.lineUnreachable',
} as const

export interface CalendarBlockedLineProps {
  readonly notice: BlockedNotice
  /** Shows the section that lists the calendars; absent when the list is already on screen. */
  readonly onPress?: (() => void) | undefined
}

export function CalendarBlockedLine({
  notice,
  onPress,
}: CalendarBlockedLineProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  return (
    <CalendarNoticeLine
      tone={colors[blockedToneKey(notice.reason)]}
      text={t(LINE_KEYS[notice.reason], {
        count: notice.names.length,
        name: notice.names[0] ?? '',
      })}
      onPress={onPress}
      testID="calendar-blocked-line"
    />
  )
}
