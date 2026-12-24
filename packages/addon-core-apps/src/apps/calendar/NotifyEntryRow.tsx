/**
 * NotifyEntryRow — the "Notifications" row above the list of calendars (the phone's Calendars page and the wide
 * layout's side panel): the way into the person's own calendar notifications. Drawn once the hub has said it has the
 * feature, or that reading it failed (the page then says so and offers to try again); a hub without it draws nothing.
 */
import React from 'react'
import { Row } from './kit-parts.js'
import { useCalendarNotify } from './calendar-notify-context.js'
import { useCalendarText } from './use-calendar-text.js'

export interface NotifyEntryRowProps {
  readonly onPress: () => void
}

export function NotifyEntryRow({ onPress }: NotifyEntryRowProps): React.JSX.Element | null {
  const t = useCalendarText()
  const { read } = useCalendarNotify()
  if (read === 'absent' || read === 'pending') return null
  return <Row label={t('v2.calendarApp.notify.title')} icon="bell" onPress={onPress} testID="calendar-notify-entry" last />
}
