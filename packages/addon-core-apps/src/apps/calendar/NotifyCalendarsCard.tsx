/**
 * NotifyCalendarsCard — "Calendars I follow": one row per calendar the hub lists, with the calendar's colour, what its
 * reminders are in one line, and the switch that follows it. The row opens the calendar's own page.
 *
 * The list of calendars is its own read: until it answers the card draws a placeholder, and a failed read is said in
 * the card, so a calendar the person follows is never shown as "not followed" because its name has not come.
 */
import React, { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { EmptyState, Section, SkeletonBox, ToggleRow, useKitTheme, type KitIconComponent } from '@dominevo/viewer-kit'
import { ErrorState } from './kit-parts.js'
import type { CalendarNotify } from './calendar-notify-context.js'
import { calendarSummary, followPatch } from './calendar-notify-model.js'
import { useCalendarPrefs } from './calendar-prefs-context.js'
import type { CalendarEntry, CalendarNotificationsAnswer } from './calendar-types.js'
import { CONTROL, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendarColors } from './use-calendar-colors.js'
import { useCalendars } from './use-calendar-data.js'
import { useCalendarText } from './use-calendar-text.js'

export interface NotifyCalendarsCardProps {
  readonly notify: CalendarNotify
  readonly answer: CalendarNotificationsAnswer
  readonly onOpen: (calendarId: string) => void
}

const NO_CALENDARS: readonly CalendarEntry[] = []

export function NotifyCalendarsCard({ notify, answer, onOpen }: NotifyCalendarsCardProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const { prefs } = useCalendarPrefs()
  const calendarsRead = useCalendars()
  const calendars = calendarsRead.data
  const colorOf = useCalendarColors(calendars ?? NO_CALENDARS, prefs)
  const title = t('v2.calendarApp.notify.calendars.title')
  if (calendars === undefined) {
    return calendarsRead.isError ? (
      <Section title={title}>
        <ErrorState title={t('v2.calendarApp.error.title')} body={t('v2.calendarApp.error.body')} onRetry={calendarsRead.refetch} fill={false} />
      </Section>
    ) : (
      <Section title={title} testID="calendar-notify-calendars-loading">
        <SkeletonBox style={styles.skeleton} />
      </Section>
    )
  }
  if (calendars.length === 0) {
    return (
      <Section title={title}>
        <EmptyState icon="calendar" title={t('v2.calendarApp.noCalendars.title')} body={t('v2.calendarApp.noCalendars.body')} fill={false} />
      </Section>
    )
  }
  return (
    <>
      {/* save-discard: following a calendar is the person's own notification switch, it acts at once; the row shows only what the hub confirmed */}
      <Section title={title}>
        {calendars.map((calendar, index) => (
          <NotifyCalendarRow
            key={calendar.id}
            calendar={calendar}
            color={colorOf(calendar.id)}
            summary={calendarSummary(answer.settings.followed[calendar.id], t)}
            following={answer.settings.followed[calendar.id]?.enabled === true}
            last={index === calendars.length - 1}
            onOpen={() => onOpen(calendar.id)}
            onFollow={(enabled) => void notify.save((newest) => followPatch(newest.settings, calendar.id, enabled, newest.suggestedReminders))}
          />
        ))}
      </Section>
      <Text style={[styles.caption, { color: colors.foregroundMuted }]}>{t('v2.calendarApp.notify.calendars.hint')}</Text>
    </>
  )
}

interface NotifyCalendarRowProps {
  readonly calendar: CalendarEntry
  readonly color: string
  readonly summary: string
  readonly following: boolean
  readonly last: boolean
  readonly onOpen: () => void
  readonly onFollow: (enabled: boolean) => void
}

/** The calendar's colour as the row's leading mark. */
function dotOf(color: string): KitIconComponent {
  return function CalendarDot(): React.JSX.Element {
    return <View style={[styles.dot, { backgroundColor: color }]} />
  }
}

function NotifyCalendarRow({ calendar, color, summary, following, last, onOpen, onFollow }: NotifyCalendarRowProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const Dot = useMemo(() => dotOf(color), [color])
  const [pressed, setPressed] = useState(false)
  // Where the switch's own zone starts in this row; `null` until the row is laid out.
  const [switchZoneX, setSwitchZoneX] = useState<number | null>(null)
  return (
    // The way into the calendar's page lies over the row beside the switch, never around it: a press on the switch
    // must not also open the page (on the web a press inside a pressable reaches both). The press is painted behind the row.
    <View style={pressed ? { backgroundColor: colors.surfaceHover } : null}>
      <ToggleRow
        label={calendar.name}
        description={summary}
        icon={Dot}
        value={following}
        onValueChange={onFollow}
        haptic="action"
        last={last}
        accessory={<View onLayout={(event) => setSwitchZoneX(event.nativeEvent.layout.x)} />}
        descriptionTestID={`calendar-notify-summary-${calendar.id}`}
        switchTestID={`calendar-notify-follow-${calendar.id}`}
        switchAccessibilityLabel={t('v2.calendarApp.notify.calendars.follow', { name: calendar.name })}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('v2.calendarApp.notify.calendars.open', { name: calendar.name })}, ${summary}`}
        onPress={onOpen}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        style={[styles.open, switchZoneX === null ? styles.openUnmeasured : { width: switchZoneX }]}
        testID={`calendar-notify-row-${calendar.id}`}
      />
    </View>
  )
}

/** The right end of a row kept for its switch until the row has been measured: wider than any platform's switch. */
const UNMEASURED_SWITCH_ZONE = CONTROL.lg + SPACING.xl * 2

const styles = StyleSheet.create({
  caption: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular, paddingHorizontal: SPACING.sm },
  dot: { width: SPACING.lg, height: SPACING.lg, borderRadius: RADIUS.pill },
  open: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  openUnmeasured: { right: UNMEASURED_SWITCH_ZONE },
  skeleton: { height: CONTROL.lg * 3 },
})
