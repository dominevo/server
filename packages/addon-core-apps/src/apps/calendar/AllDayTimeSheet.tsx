/**
 * AllDayTimeSheet — when the reminder of an all-day event arrives: the same day or the day before, and at what time.
 * The choice is staged: Done hands it to the page, which saves it; Close drops it.
 */
import React, { useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { Button, FilterChip, SegmentedControl } from './kit-parts.js'
import { minuteChoices } from './calendar-pick-model.js'
import type { CalendarAllDayTime } from './calendar-types.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'

export interface AllDayTimeSheetProps {
  readonly visible: boolean
  readonly value: CalendarAllDayTime
  readonly onConfirm: (value: CalendarAllDayTime) => void
  readonly onClose: () => void
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const HOUR_MINUTES = 60

export function AllDayTimeSheet(props: AllDayTimeSheetProps): React.JSX.Element {
  // Remount per opening so the staged value starts from the saved one.
  return props.visible ? <OpenAllDayTimeSheet {...props} /> : <></>
}

function OpenAllDayTimeSheet({ value, onConfirm, onClose }: AllDayTimeSheetProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const [staged, setStaged] = useState(value)
  const title = t('v2.calendarApp.notify.allDay.label')
  const hour = Math.floor(staged.minuteOfDay / HOUR_MINUTES)
  const minute = staged.minuteOfDay % HOUR_MINUTES
  const minutes = useMemo(() => minuteChoices(value.minuteOfDay % HOUR_MINUTES), [value.minuteOfDay])
  // A notice of several days, set elsewhere, stays a choice here so opening the sheet does not lose it.
  const days = useMemo(
    () => [
      { value: '0', label: t('v2.calendarApp.notify.allDay.pickSameDay') },
      { value: '1', label: t('v2.calendarApp.notify.allDay.pickDayBefore') },
      ...(value.daysBefore > 1 ? [{ value: String(value.daysBefore), label: t('v2.calendarApp.notify.allDay.pickDaysBefore', { count: value.daysBefore }) }] : []),
    ],
    [t, value.daysBefore],
  )
  return (
    <SheetModal
      visible
      onClose={onClose}
      dialogLabel={title}
      sheetStyle={[styles.sheet, { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.xl }]}
    >
      <SheetHeader title={title} onClose={onClose} />
      <SegmentedControl options={days} value={String(staged.daysBefore)} onChange={(daysBefore) => setStaged({ ...staged, daysBefore: Number(daysBefore) })} />
      <Text style={[styles.label, { color: colors.foregroundMuted }]}>{t('v2.calendarApp.hour')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {HOURS.map((choice) => (
          <FilterChip key={choice} label={String(choice).padStart(2, '0')} active={choice === hour} onPress={() => setStaged({ ...staged, minuteOfDay: choice * HOUR_MINUTES + minute })} raised />
        ))}
      </ScrollView>
      <Text style={[styles.label, { color: colors.foregroundMuted }]}>{t('v2.calendarApp.minute')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {minutes.map((choice) => (
          <FilterChip key={choice} label={String(choice).padStart(2, '0')} active={choice === minute} onPress={() => setStaged({ ...staged, minuteOfDay: hour * HOUR_MINUTES + choice })} raised />
        ))}
      </ScrollView>
      <Button label={t('v2.common.done')} onPress={() => onConfirm(staged)} testID="calendar-notify-allday-done" />
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: SPACING.xl, paddingTop: SPACING.xl, gap: SPACING.md },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold, textTransform: 'uppercase' },
  chips: { gap: SPACING.md },
})
