/**
 * CalendarNavBar — the row(s) under the toolbar: step back and forward, the title of what is shown, Today, the view
 * switch and (wide) New event. A phone has two rows and, in the month, the fold / unfold toggle of its mode.
 */
import React, { useMemo } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme, type SegmentOption } from '@dominevo/viewer-kit'
import { Button, FilterChip, SegmentedControl, SheetIconButton } from './kit-parts.js'
import { SCREEN_GUTTER, SHEET_ICON_BUTTON_SIZE, SPACING, TYPOGRAPHY } from './tokens.js'
import { viewTitle } from './calendar-format.js'
import type { MonthMode } from './calendar-prefs.js'
import { CALENDAR_VIEWS, type CalendarView } from './calendar-types.js'
import { useCalendarText, type CalendarText } from './use-calendar-text.js'

const VIEWS_WIDTH = 320

export interface CalendarNavBarProps {
  readonly wide: boolean
  readonly view: CalendarView
  readonly anchorMs: number
  readonly locale: string
  readonly monthMode: MonthMode
  /** Whether a calendar accepts new events: only then is New offered. */
  readonly canCreate: boolean
  readonly onStep: (direction: -1 | 1) => void
  readonly onToday: () => void
  readonly onChangeView: (view: CalendarView) => void
  readonly onToggleMonthMode: () => void
  readonly onNew: () => void
}

function viewLabels(t: CalendarText): Readonly<Record<CalendarView, string>> {
  return { month: t('v2.calendarApp.view.month'), week: t('v2.calendarApp.view.week'), agenda: t('v2.calendarApp.view.agenda'), day: t('v2.calendarApp.view.day') }
}

export function CalendarNavBar({ wide, view, anchorMs, locale, monthMode, canCreate, onStep, onToday, onChangeView, onToggleMonthMode, onNew }: CalendarNavBarProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const options = useMemo<readonly SegmentOption<CalendarView>[]>(() => {
    const labels = viewLabels(t)
    return CALENDAR_VIEWS.map((value) => ({ value, label: labels[value] }))
  }, [t])
  const title = viewTitle(view, anchorMs, locale)
  const prev = <SheetIconButton icon="chevron-left" label={t('v2.calendarApp.previous')} onPress={() => onStep(-1)} testID="calendar-prev" />
  const next = <SheetIconButton icon="chevron-right" label={t('v2.calendarApp.next')} onPress={() => onStep(1)} testID="calendar-next" />
  const today = <FilterChip label={t('v2.calendarApp.today')} active={false} onPress={onToday} />
  if (wide) {
    return (
      <View style={[styles.nav, styles.navWide]}>
        <View style={styles.stepper}>
          {prev}
          {next}
        </View>
        <Text style={[styles.navTitle, { color: colors.foreground }]} numberOfLines={1} testID="calendar-title">
          {title}
        </Text>
        {today}
        <View style={styles.spacer} />
        <View style={styles.viewsWide}>
          <SegmentedControl options={options} value={view} onChange={onChangeView} />
        </View>
        {canCreate ? <Button label={t('v2.calendarApp.newEvent')} onPress={onNew} testID="calendar-new" /> : null}
      </View>
    )
  }
  return (
    <View style={styles.nav}>
      <View style={styles.titleRow}>
        {view === 'month' ? <View style={styles.toggleSpacer} /> : null}
        {prev}
        <Text style={[styles.navTitle, styles.navTitleCentered, { color: colors.foreground }]} numberOfLines={1} testID="calendar-title">
          {title}
        </Text>
        {next}
        {view === 'month' ? (
          <SheetIconButton
            icon={monthMode === 'expanded' ? 'fold-vertical' : 'unfold-vertical'}
            label={t(monthMode === 'expanded' ? 'v2.calendarApp.monthCollapse' : 'v2.calendarApp.monthExpand')}
            onPress={onToggleMonthMode}
            testID="calendar-month-mode"
          />
        ) : null}
      </View>
      <View style={styles.titleRow}>
        <View style={styles.spacer}>
          <SegmentedControl options={options} value={view} onChange={onChangeView} />
        </View>
        {today}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  nav: { gap: SPACING.md, paddingHorizontal: SCREEN_GUTTER, paddingVertical: SPACING.md },
  navWide: { flexDirection: 'row', alignItems: 'center' },
  stepper: { flexDirection: 'row', gap: SPACING.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  navTitle: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  navTitleCentered: { flex: 1, textAlign: 'center' },
  spacer: { flex: 1 },
  // As wide as the month-mode button, so the title stays centred between the steppers.
  toggleSpacer: { width: SHEET_ICON_BUTTON_SIZE },
  viewsWide: { width: VIEWS_WIDTH },
})
