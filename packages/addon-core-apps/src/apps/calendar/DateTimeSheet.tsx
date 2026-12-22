/**
 * DateTimeSheet — pick a day, and optionally a time, for an event's start or end. Unlike the footage `DateTimePicker`, any
 * day is allowed (an event is planned ahead). The choice is staged: Done applies it, Close drops it.
 */
import React, { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { Button, FilterChip, SheetIconButton, weekdayInitials } from './kit-parts.js'
import { useCalendarText } from './use-calendar-text.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from './tokens.js'
import { addMonths, isSameDay, monthGrid, startOfDay } from './calendar-dates.js'
import { monthTitle } from './calendar-format.js'
import { minuteChoices, withClockOf, withDayOf } from './calendar-pick-model.js'

export interface DateTimeSheetProps {
  readonly visible: boolean
  readonly title: string
  readonly valueMs: number
  /** Show the hour and minute rows; absent for an all-day event. */
  readonly withTime: boolean
  readonly locale: string
  readonly onConfirm: (ms: number) => void
  readonly onClose: () => void
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const DAY_CELL = 40

export function DateTimeSheet(props: DateTimeSheetProps): React.JSX.Element {
  // Remount per opening so the staged value starts from the field's current one.
  return props.visible ? <OpenDateTimeSheet {...props} /> : <></>
}

function OpenDateTimeSheet({ title, valueMs, withTime, locale, onConfirm, onClose }: DateTimeSheetProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const [staged, setStaged] = useState(valueMs)
  const [shownMonth, setShownMonth] = useState(valueMs)
  const weeks = useMemo(() => monthGrid(shownMonth), [shownMonth])
  const initials = useMemo(() => weekdayInitials(locale), [locale])
  const stagedDate = new Date(staged)
  const minutes = useMemo(() => minuteChoices(new Date(valueMs).getMinutes()), [valueMs])
  const todayMs = startOfDay(Date.now())
  return (
    <SheetModal
      visible
      onClose={onClose}
      dialogLabel={title}
      sheetStyle={[styles.sheet, { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.xl }]}
    >
      <SheetHeader title={title} onClose={onClose} />
      <View style={styles.monthRow}>
        <SheetIconButton icon="chevron-left" label={t('v2.calendarApp.previous')} onPress={() => setShownMonth(addMonths(shownMonth, -1))} />
        <Text style={[styles.month, { color: colors.foreground }]}>{monthTitle(shownMonth, locale)}</Text>
        <SheetIconButton icon="chevron-right" label={t('v2.calendarApp.next')} onPress={() => setShownMonth(addMonths(shownMonth, 1))} />
      </View>
      <View style={styles.weekRow}>
        {initials.map((letter, index) => (
          <Text key={index} style={[styles.weekday, { color: colors.foregroundMuted }]}>
            {letter}
          </Text>
        ))}
      </View>
      {weeks.map((week) => (
        <View key={week.days[0]?.dayMs} style={styles.weekRow}>
          {week.days.map((cell) => {
            const selected = isSameDay(cell.dayMs, staged)
            return (
              <Pressable
                key={cell.dayMs}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={new Date(cell.dayMs).toLocaleDateString(locale, { dateStyle: 'full' })}
                onPress={() => setStaged(withDayOf(staged, cell.dayMs))}
                style={styles.cellHit}
              >
                <View style={[styles.cell, selected ? { backgroundColor: colors.primary } : null]}>
                  <Text
                    style={[
                      styles.cellText,
                      TABULAR,
                      { color: selected ? colors.primaryForeground : isSameDay(cell.dayMs, todayMs) ? colors.primary : cell.inMonth ? colors.foreground : colors.foregroundDisabled },
                    ]}
                  >
                    {new Date(cell.dayMs).getDate()}
                  </Text>
                </View>
              </Pressable>
            )
          })}
        </View>
      ))}
      {withTime ? (
        <>
          <Text style={[styles.label, { color: colors.foregroundMuted }]}>{t('v2.calendarApp.hour')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {HOURS.map((hour) => (
              <FilterChip
                key={hour}
                label={String(hour).padStart(2, '0')}
                active={hour === stagedDate.getHours()}
                onPress={() => setStaged(withClockOf(staged, hour, stagedDate.getMinutes()))}
                raised
              />
            ))}
          </ScrollView>
          <Text style={[styles.label, { color: colors.foregroundMuted }]}>{t('v2.calendarApp.minute')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {minutes.map((minute) => (
              <FilterChip
                key={minute}
                label={String(minute).padStart(2, '0')}
                active={minute === stagedDate.getMinutes()}
                onPress={() => setStaged(withClockOf(staged, stagedDate.getHours(), minute))}
                raised
              />
            ))}
          </ScrollView>
        </>
      ) : null}
      <Button label={t('v2.common.done')} onPress={() => onConfirm(withTime ? staged : startOfDay(staged))} testID="calendar-datetime-done" />
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: SPACING.xl, paddingTop: SPACING.xl, gap: SPACING.md },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  month: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  weekRow: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  cellHit: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  cell: { width: DAY_CELL, height: DAY_CELL, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  cellText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold, textTransform: 'uppercase' },
  chips: { gap: SPACING.md },
})
