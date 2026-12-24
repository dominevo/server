/**
 * CalendarScreen — the Calendar app: a month / week / agenda / day view over the hub's calendars, an event sheet, and
 * (with `calendars.edit`) a form to create, change and delete events. What the hub has not answered is never drawn as
 * an empty calendar (`CalendarBody`).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { ScreenToolbar, useConfirm, useKitTheme, type KitHeaderAction } from '@dominevo/viewer-kit'
import { useNavigation } from '@react-navigation/native'
import { useDateLocale, useKitWideDetailLayout } from './kit-parts.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { CalendarBlockedLine } from './CalendarBlockedLine.js'
import { CalendarBody } from './CalendarBody.js'
import { CalendarNavBar } from './CalendarNavBar.js'
import { CalendarsList } from './CalendarsList.js'
import { NotifyEntryRow } from './NotifyEntryRow.js'
import { DayEventsSheet } from './DayEventsSheet.js'
import { EventDetailSheet, type ReadOnlyReason } from './EventDetailSheet.js'
import { isSeries, moveTargets as moveTargetsOf } from './calendar-move-model.js'
import { EventFormSheet } from './EventFormSheet.js'
import { blockedNotice } from './calendar-blocked.js'
import { answerOf, combineAnswers, type AnswerState } from './calendar-answers.js'
import { startOfDay } from './calendar-dates.js'
import { canWrite, newEventState, writableCalendars } from './calendar-form-model.js'
import { fetchWindow, stepAnchor, visibleRange } from './calendar-nav.js'
import { useCalendarNotify } from './calendar-notify-context.js'
import { reminderPauseOf } from './calendar-notify-model.js'
import { useCalendarPrefs } from './calendar-prefs-context.js'
import { sheetForDay, sheetForEvent, sheetForNew } from './calendar-sheet-state.js'
import type { CalendarEntry, CalendarView } from './calendar-types.js'
import { useCalendarColors } from './use-calendar-colors.js'
import { useCalendarEvents, useCalendars, useEditFeature, useEventWriters, useShownEvents } from './use-calendar-data.js'
import { useCalendarText } from './use-calendar-text.js'
import { useCalendarWrites } from './use-calendar-writes.js'
import { useLandingTarget } from './use-landing-target.js'
import { useSheetRequests } from './use-sheet-requests.js'

const NOW_TICK_MS = 60_000
const PANEL_WIDTH = 272

/** The routes of the app's own stack this screen leads to. */
export interface CalendarNavigation {
  readonly navigate: (route: 'Calendars' | 'Notifications' | 'NotifyCalendar') => void
  readonly goBack: () => void
}

export function CalendarScreen(): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const navigation = useNavigation<CalendarNavigation>()
  const locale = useDateLocale()
  const wide = useKitWideDetailLayout()
  const confirm = useConfirm()
  const { prefs, setView, setMonthMode } = useCalendarPrefs()
  const view = prefs.view
  const edit = useEditFeature()
  const notify = useCalendarNotify()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [anchorMs, setAnchorMs] = useState(() => startOfDay(Date.now()))
  const [selectedMs, setSelectedMs] = useState(() => startOfDay(Date.now()))
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const todayMs = startOfDay(nowMs)
  const range = useMemo(() => visibleRange(view, anchorMs), [view, anchorMs])
  const calendarsRead = useCalendars()
  const eventsRead = useCalendarEvents(useMemo(() => fetchWindow(range), [range]))
  const writers = useEventWriters(eventsRead.refetch)
  const calendars = useMemo(() => calendarsRead.data ?? [], [calendarsRead.data])
  const events = useShownEvents(eventsRead.data, prefs)
  const colorOf = useCalendarColors(calendars, prefs)
  const notice = useMemo(() => blockedNotice(calendars, prefs), [calendars, prefs])
  const writable = useMemo(() => (edit.granted ? writableCalendars(calendars) : []), [edit.granted, calendars])

  // Whether "this calendar is not listed / you may not edit" would be a fact: both reads have answered. A read that failed or
  // is waiting for the network is told as "cannot check right now", never guessed.
  const answers = combineAnswers([answerOf({ hasData: calendarsRead.data !== undefined, isError: calendarsRead.isError, paused: calendarsRead.paused }), edit.answer])
  const settled = answers === 'answered'
  // ONE top-level sheet by construction: nothing, a day's list, an event's read-only detail, or the form. Every opening is a
  // request (see use-sheet-requests); a write answered later checks it still belongs to the sheet it started from.
  const sheets = useSheetRequests({
    answers,
    sheetForEvent: (event) => sheetForEvent(event, settled ? calendars.find((calendar) => calendar.id === event.calendarId) : undefined, settled && edit.granted),
    confirmDiscard: () =>
      confirm({
        title: t('v2.calendarApp.discardTitle'),
        message: t('v2.calendarApp.discardBody'),
        confirmLabel: t('v2.calendarApp.discardConfirm'),
        cancelLabel: t('v2.calendarApp.discardKeep'),
        destructive: true,
      }),
  })
  const { sheet, sheetError, requestEvent, requestSheet, supersede } = sheets
  const { save, remove } = useCalendarWrites(sheet, sheets, writers, t)
  const goTo = useCallback(
    (dayMs: number) => {
      supersede()
      setAnchorMs(dayMs)
      setSelectedMs(dayMs)
    },
    [supersede],
  )
  useLandingTarget({ events: eventsRead.data, answers, goTo, requestEvent })
  const changeView = (next: CalendarView): void => {
    supersede()
    setView(next)
  }
  const openNew = (): void => requestSheet(sheetForNew(newEventState(selectedMs, nowMs, writable[0]?.id ?? null)))

  const subject = sheet.kind === 'detail' ? sheet.event : sheet.kind === 'form' ? sheet.editing : null
  const subjectCalendar = subject === null ? undefined : calendars.find((calendar) => calendar.id === subject.calendarId)
  const mayUpdate = settled && edit.granted && canWrite(subjectCalendar, 'update')
  const mayDelete = settled && edit.granted && canWrite(subjectCalendar, 'delete')
  // The move removes the event from its calendar, so it needs the same right Delete does.
  const moveTargets = useMemo(
    () =>
      sheet.kind === 'form' && sheet.editing !== null && mayDelete
        ? moveTargetsOf(calendars, subjectCalendar, sheet.editing)
        : [],
    [sheet, mayDelete, calendars, subjectCalendar],
  )
  const readOnlyReason = readOnlyReasonOf(answers, edit.granted, subjectCalendar, mayUpdate)

  const actions: readonly KitHeaderAction[] = [
    ...(wide ? [] : [{ id: 'calendars', icon: 'list', label: t('v2.calendarApp.calendars'), onPress: () => navigation.navigate('Calendars') }]),
    ...(writable.length > 0 && !wide ? [{ id: 'new', icon: 'plus', label: t('v2.calendarApp.newEvent'), onPress: openNew }] : []),
  ]

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar title={t('v2.calendarApp.title')} actions={actions} />
      <View style={styles.split}>
        {wide && calendarsRead.data !== undefined && calendarsRead.data.length > 0 ? (
          <View style={[styles.panel, { borderRightColor: colors.border }]} testID="calendar-panel">
            <ScrollView contentContainerStyle={styles.panelContent}>
              <NotifyEntryRow onPress={() => navigation.navigate('Notifications')} />
              <Text style={[styles.panelLabel, { color: colors.foregroundSubtle }]}>{t('v2.calendarApp.hubCalendars')}</Text>
              <CalendarsList calendars={calendarsRead.data} />
            </ScrollView>
          </View>
        ) : null}
        <View style={styles.main}>
          <CalendarNavBar
            wide={wide}
            view={view}
            anchorMs={anchorMs}
            locale={locale}
            monthMode={prefs.monthMode}
            canCreate={writable.length > 0}
            onStep={(direction) => goTo(stepAnchor(view, anchorMs, direction))}
            onToday={() => goTo(todayMs)}
            onChangeView={changeView}
            onToggleMonthMode={() => {
              supersede()
              setMonthMode(prefs.monthMode === 'expanded' ? 'compact' : 'expanded')
            }}
            onNew={openNew}
          />
          {notice === null ? null : <CalendarBlockedLine notice={notice} onPress={wide ? undefined : () => navigation.navigate('Calendars')} />}
          <View style={styles.body}>
            <CalendarBody
              wide={wide}
              view={view}
              monthMode={prefs.monthMode}
              range={range}
              anchorMs={anchorMs}
              selectedMs={selectedMs}
              todayMs={todayMs}
              nowMs={nowMs}
              locale={locale}
              calendarsRead={calendarsRead}
              eventsRead={eventsRead}
              events={events}
              blocked={notice !== null}
              colorOf={colorOf}
              onSelectDay={setSelectedMs}
              onOpenDay={(dayMs) => {
                setSelectedMs(dayMs)
                requestSheet(sheetForDay(dayMs))
              }}
              onOpenEvent={requestEvent}
            />
          </View>
        </View>
      </View>
      <DayEventsSheet dayMs={sheet.kind === 'day' ? sheet.dayMs : null} events={events} blocked={notice !== null} locale={locale} colorOf={colorOf} onOpenEvent={requestEvent} onClose={sheets.dismiss} />
      <EventDetailSheet
        event={sheet.kind === 'detail' ? sheet.event : null}
        calendar={subjectCalendar}
        color={subject === null ? colors.primary : colorOf(subject.calendarId)}
        locale={locale}
        canDelete={mayDelete}
        readOnlyReason={readOnlyReason}
        onDelete={() => {
          if (sheet.kind === 'detail') void remove(sheet.event)
        }}
        onClose={sheets.dismiss}
        error={sheet.kind === 'detail' ? sheetError : null}
      />
      <EventFormSheet
        visible={sheet.kind === 'form'}
        initial={sheet.kind === 'form' ? sheet.initial : newEventState(selectedMs, nowMs, null)}
        editing={sheet.kind === 'form' && sheet.editing !== null}
        calendars={calendars}
        moveTargets={moveTargets}
        colorOf={colorOf}
        series={sheet.kind === 'form' && sheet.editing !== null && isSeries(sheet.editing)}
        followed={notify.answer?.settings.followed}
        reminderPause={notify.answer === null ? null : reminderPauseOf(notify.answer.settings, nowMs)}
        locale={locale}
        saving={writers.saving}
        deleting={writers.deleting}
        onDirtyChange={sheets.onFormDirtyChange}
        error={sheet.kind === 'form' ? sheetError : null}
        onDelete={
          sheet.kind === 'form' && sheet.editing !== null && mayDelete
            ? () => {
                if (sheet.kind === 'form' && sheet.editing !== null) void remove(sheet.editing)
              }
            : undefined
        }
        onSave={(state) => void save(state)}
        onClose={sheets.dismiss}
      />
    </View>
  )
}

function readOnlyReasonOf(answers: AnswerState, canEditFeature: boolean, calendar: CalendarEntry | undefined, mayUpdate: boolean): ReadOnlyReason | null {
  if (mayUpdate) return null
  if (answers !== 'answered') return 'cannot-check'
  if (!canEditFeature) return 'permission'
  if (calendar === undefined) return 'not-listed'
  return calendar.writesBlocked?.reason === 'reconnect-required' ? 'reconnect-required' : 'source-read-only'
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  split: { flex: 1, flexDirection: 'row' },
  main: { flex: 1 },
  panel: { width: PANEL_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  panelContent: { padding: SPACING.xl, gap: SPACING.lg },
  panelLabel: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold, textTransform: 'uppercase' },
  body: { flex: 1 },
})
