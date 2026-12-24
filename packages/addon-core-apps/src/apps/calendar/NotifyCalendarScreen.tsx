/**
 * NotifyCalendarScreen — one calendar's notifications, for the person only: the switch that follows it and their own
 * list of reminders for its timed events. Opened from the calendar's row on the Notifications page.
 *
 * A calendar never followed has no list yet: switching it on starts it from the reminders the hub suggests. Switched
 * off, the list stays on the hub and on this page, so switching back on finds it again. A calendar the hub no longer
 * lists says so instead of drawing controls for it.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { EmptyState, KitScreenScroll, ScreenToolbar, Section, SkeletonBox, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import { useNavigation } from '@react-navigation/native'
import { ErrorState } from './kit-parts.js'
import type { CalendarNavigation } from './CalendarScreen.js'
import { NOTIFY_COLUMN_WIDTH, NotifySaveFailedLine } from './NotificationsScreen.js'
import { ReminderList } from './ReminderList.js'
import { useCalendarNotify } from './calendar-notify-context.js'
import { followPatch, remindersPatch } from './calendar-notify-model.js'
import { CONTROL, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendars } from './use-calendar-data.js'
import { useCalendarText } from './use-calendar-text.js'

export function NotifyCalendarScreen(): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const navigation = useNavigation<CalendarNavigation>()
  const notify = useCalendarNotify()
  const calendarsRead = useCalendars()
  const calendarId = notify.openCalendarId
  const calendar = calendarsRead.data?.find((entry) => entry.id === calendarId)
  const { answer } = notify
  const followed = calendarId === null ? undefined : answer?.settings.followed[calendarId]
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar title={calendar?.name ?? t('v2.calendarApp.unknownCalendar')} onBack={() => navigation.goBack()} />
      {calendarsRead.isError || notify.read === 'failed' ? (
        <ErrorState
          title={t('v2.calendarApp.notify.error.title')}
          body={t('v2.calendarApp.error.body')}
          onRetry={() => {
            calendarsRead.refetch()
            notify.retry()
          }}
        />
      ) : calendarsRead.data === undefined || notify.read === 'pending' ? (
        <View style={styles.content} testID="calendar-notify-calendar-loading">
          <View style={styles.column}>
            <SkeletonBox style={styles.skeleton} />
          </View>
        </View>
      ) : calendar === undefined || calendarId === null || answer === null ? (
        <EmptyState icon="calendar" title={t('v2.calendarApp.notify.gone.title')} body={t('v2.calendarApp.notify.gone.body')} />
      ) : (
        <KitScreenScroll contentContainerStyle={styles.content}>
          <View style={styles.column}>
            <NotifySaveFailedLine notify={notify} />
            {/* save-discard: the person's own notification choices for one calendar act at once, one hub write per change; the page shows only what the hub confirmed */}
            <Section>
              <ToggleRow
                label={t('v2.calendarApp.notify.calendar.follow')}
                value={followed?.enabled === true}
                onValueChange={(enabled) => {
                  const patch = followPatch(answer.settings, calendarId, enabled, answer.suggestedReminders)
                  if (patch !== null) void notify.save(patch)
                }}
                haptic="action"
                switchTestID="calendar-notify-calendar-follow"
                last
              />
            </Section>
            {followed === undefined ? null : (
              <>
                <Section title={t('v2.calendarApp.notify.calendar.mine')}>
                  <ReminderList
                    reminders={followed.reminders}
                    disabled={notify.saving}
                    onChange={(reminders) => {
                      const patch = remindersPatch(answer.settings, calendarId, reminders)
                      if (patch !== null) void notify.save(patch)
                    }}
                    testID="calendar-notify-reminder"
                  />
                </Section>
                <Text style={[styles.note, { color: colors.foregroundMuted }]}>{t('v2.calendarApp.notify.calendar.note')}</Text>
              </>
            )}
          </View>
        </KitScreenScroll>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg, paddingBottom: SPACING['3xl'] },
  column: { width: '100%', maxWidth: NOTIFY_COLUMN_WIDTH, alignSelf: 'center', gap: SPACING.lg },
  note: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular, paddingHorizontal: SPACING.sm },
  skeleton: { height: CONTROL.lg * 3, borderRadius: RADIUS.xl },
})
