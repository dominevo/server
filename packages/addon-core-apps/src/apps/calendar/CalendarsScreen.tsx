/**
 * CalendarsScreen — the phone's page of the hub's calendars (`CalendarsList`); the wide layout shows the same list as a
 * side panel of the Calendar screen.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, KitScreenScroll, ScreenToolbar, useKitTheme } from '@dominevo/viewer-kit'
import { useNavigation } from '@react-navigation/native'
import { ErrorState } from './kit-parts.js'
import { SCREEN_GUTTER, SPACING } from './tokens.js'
import { CalendarsList } from './CalendarsList.js'
import type { CalendarNavigation } from './CalendarScreen.js'
import { NotifyEntryRow } from './NotifyEntryRow.js'
import { useCalendars } from './use-calendar-data.js'
import { useCalendarText } from './use-calendar-text.js'

export function CalendarsScreen(): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const navigation = useNavigation<CalendarNavigation>()
  const calendarsRead = useCalendars()
  const calendars = calendarsRead.data
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar title={t('v2.calendarApp.calendars')} onBack={() => navigation.goBack()} />
      {calendarsRead.isError ? (
        <ErrorState title={t('v2.calendarApp.error.title')} body={t('v2.calendarApp.error.body')} onRetry={calendarsRead.refetch} />
      ) : calendars === undefined ? null : calendars.length === 0 ? (
        <EmptyState icon="calendar" title={t('v2.calendarApp.noCalendars.title')} body={t('v2.calendarApp.noCalendars.body')} />
      ) : (
        <KitScreenScroll contentContainerStyle={styles.content}>
          <NotifyEntryRow onPress={() => navigation.navigate('Notifications')} />
          <CalendarsList calendars={calendars} />
        </KitScreenScroll>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING['3xl'], gap: SPACING.lg },
})
