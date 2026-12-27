/**
 * CalendarScreen — the two sections of the bottom bar that show events (planning#1575): the Calendar (a month / week /
 * day view over the hub's calendars) and the Agenda (the list of the days ahead, from today). Both own the event sheet
 * and, with `calendars.edit`, the form to create, change and delete events. What the hub has not answered is never
 * drawn as an empty calendar (`CalendarBody`).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  ScreenToolbar,
  useConfirm,
  useKitTheme,
  useNotice,
  type KitHeaderAction,
} from '@dominevo/viewer-kit'
import { useDateLocale, useKitBottomInset, useKitWideDetailLayout } from './kit-parts.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { CalendarBlockedLine } from './CalendarBlockedLine.js'
import { CalendarBody } from './CalendarBody.js'
import { CalendarNavBar } from './CalendarNavBar.js'
import { CalendarsList } from './CalendarsList.js'
import { DayEventsSheet } from './DayEventsSheet.js'
import { DayWeatherSheet } from './DayWeatherSheet.js'
import { EventDetailSheet } from './EventDetailSheet.js'
import { isSeries, moveTargets as moveTargetsOf } from './calendar-move-model.js'
import { EventFormSheet } from './EventFormSheet.js'
import { blockedNotice } from './calendar-blocked.js'
import { readOnlyReasonOf } from './calendar-read-only.js'
import { answerOf, combineAnswers } from './calendar-answers.js'
import { startOfDay } from './calendar-dates.js'
import { canWrite, newEventState, writableCalendars } from './calendar-form-model.js'
import { useCalendarDay } from './calendar-day-context.js'
import { agendaRange, fetchWindow, stepAnchor, visibleRange } from './calendar-nav.js'
import { useCalendarNotify } from './calendar-notify-context.js'
import { reminderPauseOf } from './calendar-notify-model.js'
import { useCalendarPrefs } from './calendar-prefs-context.js'
import { useCalendarSections } from './calendar-sections-context.js'
import { sheetForDay, sheetForEvent, sheetForNew, sheetForWeather } from './calendar-sheet-state.js'
import { eventLocalSpan } from './calendar-layout.js'
import type { CalendarEvent, CalendarView } from './calendar-types.js'
import { useCalendarColors } from './use-calendar-colors.js'
import { useAgendaMore } from './use-agenda-more.js'
import {
  useCalendarEvents,
  useCalendars,
  useEditFeature,
  useEventWriters,
  useShownEvents,
} from './use-calendar-data.js'
import { useCalendarText } from './use-calendar-text.js'
import { useCalendarWrites } from './use-calendar-writes.js'
import { useLandingTarget } from './use-landing-target.js'
import { useSheetRequests } from './use-sheet-requests.js'
import { useCalendarWeather } from './use-weather-forecast.js'
import { HOME_PLACE_ID } from './weather-access.js'

const NOW_TICK_MS = 60_000
const PANEL_WIDTH = 272

/** The routes of the app's own stack a section leads to. */
export interface CalendarNavigation {
  readonly navigate: (route: 'NotifyCalendar' | 'WeatherPlaces') => void
  readonly goBack: () => void
}

/** Which of the two sections this screen draws. */
export type CalendarScreenMode = 'calendar' | 'agenda'

export interface CalendarScreenProps {
  readonly mode?: CalendarScreenMode
}

export function CalendarScreen({ mode = 'calendar' }: CalendarScreenProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const sections = useCalendarSections()
  const bottomInset = useKitBottomInset()
  const agenda = mode === 'agenda'
  const locale = useDateLocale()
  const wide = useKitWideDetailLayout()
  const confirm = useConfirm()
  const tell = useNotice()
  const { prefs, setView, setMonthMode } = useCalendarPrefs()
  const view = prefs.view
  const edit = useEditFeature()
  const notify = useCalendarNotify()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const { anchorMs, selectedMs, setAnchorMs, setSelectedMs, landingApplied } = useCalendarDay()
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const todayMs = startOfDay(nowMs)
  const firstRange = useMemo(
    () => (agenda ? agendaRange(todayMs) : visibleRange(view, anchorMs)),
    [agenda, todayMs, view, anchorMs],
  )
  const calendarsRead = useCalendars()
  const firstRead = useCalendarEvents(useMemo(() => fetchWindow(firstRange), [firstRange]))
  // The Agenda grows past its first window as the person reaches the end of its list.
  const reading = useAgendaMore(agenda, todayMs, firstRead)
  const range = agenda ? reading.range : firstRange
  const eventsRead = agenda ? reading.eventsRead : firstRead
  // Beside the calendar's own reads and never before them: the days are drawn, then the weather arrives.
  const weather = useCalendarWeather(agenda || view === 'month' ? range : null, todayMs, nowMs)
  const writers = useEventWriters(eventsRead.refetch)
  const calendars = useMemo(() => calendarsRead.data ?? [], [calendarsRead.data])
  const events = useShownEvents(eventsRead.data, prefs)
  const colorOf = useCalendarColors(calendars, prefs)
  const notice = useMemo(() => blockedNotice(calendars, prefs), [calendars, prefs])
  const writable = useMemo(
    () => (edit.granted ? writableCalendars(calendars) : []),
    [edit.granted, calendars],
  )

  // Whether "this calendar is not listed / you may not edit" would be a fact: both reads have answered. A read that failed or
  // is waiting for the network is told as "cannot check right now", never guessed.
  const answers = combineAnswers([
    answerOf({
      hasData: calendarsRead.data !== undefined,
      isError: calendarsRead.isError,
      paused: calendarsRead.paused,
    }),
    edit.answer,
  ])
  const settled = answers === 'answered'
  // ONE top-level sheet by construction: nothing, a day's list, an event's read-only detail, or the form. Every opening is a
  // request (see use-sheet-requests); a write answered later checks it still belongs to the sheet it started from.
  const sheets = useSheetRequests({
    answers,
    sheetForEvent: (event) =>
      sheetForEvent(
        event,
        settled ? calendars.find((calendar) => calendar.id === event.calendarId) : undefined,
        settled && edit.granted,
      ),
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
    [supersede, setAnchorMs, setSelectedMs],
  )
  // A link is answered by the section that is showing, through the sheet's own rules: a write in flight is waited for
  // and typed input is asked about before anything is closed. A day belongs to the Calendar, so the Agenda hands over.
  const { open: openSection } = sections
  const { requestLeave } = sheets
  const onTargetDay = useCallback(
    (dayMs: number): void =>
      requestLeave(() => {
        goTo(dayMs)
        if (agenda) openSection('calendar')
      }),
    [requestLeave, goTo, agenda, openSection],
  )
  // The Agenda opens the event where it is; the Calendar also shows the event's day.
  const onTargetEvent = useCallback(
    (event: CalendarEvent): void => {
      if (!agenda) goTo(startOfDay(eventLocalSpan(event).startMs))
      requestEvent(event)
    },
    [agenda, goTo, requestEvent],
  )
  const onTargetMissing = useCallback(
    (): void =>
      tell({
        title: t('v2.calendarApp.target.missing.title'),
        message: t('v2.calendarApp.target.missing.body'),
      }),
    [tell, t],
  )
  useLandingTarget({
    events: eventsRead.data,
    answers,
    todayMs,
    onDay: onTargetDay,
    onEvent: onTargetEvent,
    onMissing: onTargetMissing,
    applied: landingApplied,
  })
  const openWeather = useCallback(
    (date: string): void => requestSheet(sheetForWeather(date)),
    [requestSheet],
  )
  const changeView = (next: CalendarView): void => {
    supersede()
    setView(next)
  }
  // The Agenda has no selected day: a new event there starts from today.
  const newDayMs = agenda ? todayMs : selectedMs
  const openNew = (): void =>
    requestSheet(sheetForNew(newEventState(newDayMs, nowMs, writable[0]?.id ?? null)))

  const subject =
    sheet.kind === 'detail' ? sheet.event : sheet.kind === 'form' ? sheet.editing : null
  const subjectCalendar =
    subject === null ? undefined : calendars.find((calendar) => calendar.id === subject.calendarId)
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

  // The wide Calendar keeps "New event" in its navigation bar; the Agenda has no such bar, so it keeps it here on every width.
  const actions: readonly KitHeaderAction[] =
    writable.length > 0 && (agenda || !wide)
      ? [{ id: 'new', icon: 'plus', label: t('v2.calendarApp.newEvent'), onPress: openNew }]
      : []
  const showPanel = wide && !agenda
  // The line leads to where the calendars are listed: the Calendars section on a phone, the panel of the Calendar on a
  // wide window. On the wide Calendar the panel is beside the line, so it is plain text.
  const blockedLinePress = !wide
    ? () => sections.open('calendars')
    : agenda
      ? () => sections.open('calendar')
      : undefined
  // The grids (week, day, the wide month, the expanded phone month) do not clear the bottom bar themselves; the two
  // lists (the agenda and the compact phone month, both a `KitScreenScroll`) do.
  const padsBody = !agenda && (view !== 'month' || wide || prefs.monthMode === 'expanded')

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar
        title={t(agenda ? 'v2.calendarApp.view.agenda' : 'v2.calendarApp.title')}
        actions={actions}
      />
      <View style={styles.split}>
        {showPanel && calendarsRead.data !== undefined && calendarsRead.data.length > 0 ? (
          <View style={[styles.panel, { borderRightColor: colors.border }]} testID="calendar-panel">
            <ScrollView
              contentContainerStyle={[
                styles.panelContent,
                { paddingBottom: SPACING.xl + bottomInset },
              ]}
              testID="calendar-panel-scroll"
            >
              <Text style={[styles.panelLabel, { color: colors.foregroundSubtle }]}>
                {t('v2.calendarApp.hubCalendars')}
              </Text>
              <CalendarsList calendars={calendarsRead.data} />
            </ScrollView>
          </View>
        ) : null}
        <View style={styles.main}>
          {agenda ? null : (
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
          )}
          {notice === null ? null : (
            <CalendarBlockedLine notice={notice} onPress={blockedLinePress} />
          )}
          <View
            style={[
              styles.body,
              agenda ? styles.agendaBody : null,
              padsBody ? { paddingBottom: bottomInset } : null,
            ]}
            testID="calendar-body"
          >
            <CalendarBody
              wide={wide}
              view={agenda ? 'agenda' : view}
              monthMode={prefs.monthMode}
              range={range}
              anchorMs={anchorMs}
              selectedMs={selectedMs}
              todayMs={todayMs}
              nowMs={nowMs}
              locale={locale}
              calendarsRead={calendarsRead}
              eventsRead={eventsRead}
              agendaMore={agenda ? reading.more : undefined}
              events={events}
              blocked={notice !== null}
              colorOf={colorOf}
              onSelectDay={setSelectedMs}
              onOpenDay={(dayMs) => {
                setSelectedMs(dayMs)
                requestSheet(sheetForDay(dayMs))
              }}
              onOpenEvent={requestEvent}
              weather={weather}
              onOpenWeather={openWeather}
            />
          </View>
        </View>
      </View>
      <DayEventsSheet
        dayMs={sheet.kind === 'day' ? sheet.dayMs : null}
        events={events}
        blocked={notice !== null}
        locale={locale}
        colorOf={colorOf}
        onOpenEvent={requestEvent}
        weather={weather}
        onOpenWeather={openWeather}
        onClose={sheets.dismiss}
      />
      <DayWeatherSheet
        date={sheet.kind === 'weather' ? sheet.date : null}
        placeId={HOME_PLACE_ID}
        nowMs={nowMs}
        locale={locale}
        onClose={sheets.dismiss}
      />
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
        initial={sheet.kind === 'form' ? sheet.initial : newEventState(newDayMs, nowMs, null)}
        editing={sheet.kind === 'form' && sheet.editing !== null}
        calendars={calendars}
        moveTargets={moveTargets}
        colorOf={colorOf}
        series={sheet.kind === 'form' && sheet.editing !== null && isSeries(sheet.editing)}
        followed={notify.answer?.settings.followed}
        reminderPause={
          notify.answer === null ? null : reminderPauseOf(notify.answer.settings, nowMs)
        }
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

const styles = StyleSheet.create({
  page: { flex: 1 },
  split: { flex: 1, flexDirection: 'row' },
  main: { flex: 1 },
  panel: { width: PANEL_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  panelContent: { padding: SPACING.xl, gap: SPACING.lg },
  panelLabel: {
    fontSize: TYPOGRAPHY.size.xs,
    fontWeight: TYPOGRAPHY.weight.bold,
    textTransform: 'uppercase',
  },
  body: { flex: 1 },
  agendaBody: { paddingTop: SPACING.lg },
})
