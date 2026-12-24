/**
 * EventFormSheet — create or change an event: title, all-day, start and end, calendar, place and notes. Save is disabled
 * until `problemsOf` is empty (and, on a repeating event, until a move is not combined with other edits; on any event, until a move is not combined with giving up its own reminders); a refusal from the hub is printed under the form and the sheet stays open.
 * The reminders are shown once the person's own notifications are known: a timed event shows its own list, or the
 * person's own for its calendar until they change it here (then it is the event's, for everybody who follows the
 * calendar); an all-day event shows the one switch it has. Like every field of the form they are saved by Save.
 * Repeat and links are not here: the hub's event has no such fields yet (`calendar-types.ts`).
 */
import React, { useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SheetHeader, SheetModal, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import { ActionSheet, Button, Row, TextField } from './kit-parts.js'
import { useCalendarText } from './use-calendar-text.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { moveConflictKey } from './calendar-move-model.js'
import { clockLabel, shortDayTitle } from './calendar-format.js'
import { isFormDirty, personalReminders, problemsOf, withAllDay, withEnd, withStart, writableCalendars, type EventFormState, type FormProblem } from './calendar-form-model.js'
import { SOURCE_KEYS } from './calendar-messages.js'
import { addReminder, removeReminder, type ReminderPause } from './calendar-notify-model.js'
import type { CalendarEntry, CalendarReminder, MyCalendarNotifications } from './calendar-types.js'
import { DateTimeSheet } from './DateTimeSheet.js'
import { ReminderList } from './ReminderList.js'

export interface EventFormSheetProps {
  readonly visible: boolean
  /** The state to start from: `newEventState` or `stateFromEvent`. Read when the sheet opens. */
  readonly initial: EventFormState
  /** True when changing an existing event. */
  readonly editing: boolean
  readonly calendars: readonly CalendarEntry[]
  /** Editing only: the calendars the event can move to (`moveTargets`); empty hides the change, as does a session that may not delete. */
  readonly moveTargets?: readonly CalendarEntry[]
  /** The theme colour of a calendar (`useCalendarColors`): the dot of the Calendar row. */
  readonly colorOf?: (calendarId: string) => string
  /** The event repeats: it moves as a whole, and not together with other edits. */
  readonly series?: boolean
  /**
   * The calendars the person follows, with their own reminders, once the hub has answered. Absent (not answered, or a
   * hub without calendar notifications) hides the reminders: what is not known is not drawn as "none".
   */
  readonly followed?: FollowedCalendars
  /** Why no event reminder reaches the person now, whatever this event says. */
  readonly reminderPause?: ReminderPause
  readonly locale: string
  readonly saving: boolean
  /** A delete is in flight: Save is off meanwhile, as Delete is while a save is. */
  readonly deleting: boolean
  /** The hub's refusal or the transport failure, already translated. */
  readonly error: string | null
  /** Editing only, and only when the calendar lists `delete`: a danger button asks the screen to delete. */
  readonly onDelete?: () => void
  readonly onSave: (state: EventFormState) => void
  /** Told whenever the form differs from what it opened with, so the screen can ask before another sheet replaces it. */
  readonly onDirtyChange?: (dirty: boolean) => void
  readonly onClose: () => void
}

type Picking = 'start' | 'end' | 'calendar' | null
type FollowedCalendars = MyCalendarNotifications['followed']

const NO_CALENDARS: readonly CalendarEntry[] = []

export function EventFormSheet(props: EventFormSheetProps): React.JSX.Element {
  return props.visible ? <OpenEventForm {...props} /> : <></>
}

function OpenEventForm({ initial, editing, calendars, moveTargets = NO_CALENDARS, colorOf, series = false, followed, reminderPause = null, locale, saving, deleting, error, onDelete, onSave, onDirtyChange, onClose }: EventFormSheetProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const [state, setState] = useState(initial)
  const [picking, setPicking] = useState<Picking>(null)
  const problems = problemsOf(state)
  const dirty = isFormDirty(initial, state)
  useEffect(() => {
    onDirtyChange?.(dirty)
    return () => onDirtyChange?.(false)
  }, [dirty, onDirtyChange])
  const writable = useMemo(() => writableCalendars(calendars), [calendars])
  const chosen = calendars.find((calendar) => calendar.id === state.calendarId)
  const when = (ms: number): string => (state.allDay ? shortDayTitle(ms, locale) : `${shortDayTitle(ms, locale)}  ${clockLabel(ms, locale)}`)
  const hint = problemHint(problems, t)
  const canChange = editing && moveTargets.length > 0
  const moveConflict = moveConflictKey(series, initial, state)
  const shownReminders: readonly CalendarReminder[] = (state.reminders ?? personalReminders(followed?.[state.calendarId ?? ''])).map((minutesBefore) => ({ minutesBefore }))
  const keepReminders = (reminders: readonly CalendarReminder[]): void => setState({ ...state, reminders: reminders.map((reminder) => reminder.minutesBefore) })
  const choices = editing ? [...calendars.filter((calendar) => calendar.id === initial.calendarId), ...moveTargets] : writable
  return (
    <SheetModal
      visible
      onClose={onClose}
      dialogLabel={editing ? t('v2.calendarApp.form.editTitle') : t('v2.calendarApp.form.newTitle')}
      sheetStyle={[styles.sheet, { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.xl }]}
    >
      <SheetHeader title={editing ? t('v2.calendarApp.form.editTitle') : t('v2.calendarApp.form.newTitle')} onClose={onClose} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <TextField label={t('v2.calendarApp.form.title')} placeholder={t('v2.calendarApp.form.titlePlaceholder')} value={state.title} onChangeText={(title) => setState({ ...state, title })} testID="calendar-form-title" />
        {/* Plain groups, not `Section bare`: that one is `flex: 1`, which has no height inside a scroll body on the web. */}
        <View>
          <ToggleRow label={t('v2.calendarApp.form.allDay')} value={state.allDay} onValueChange={(allDay) => setState(withAllDay(state, allDay))} />
          <Row label={t('v2.calendarApp.form.starts')} value={when(state.startMs)} onPress={() => setPicking('start')} testID="calendar-form-starts" />
          <Row label={t('v2.calendarApp.form.ends')} value={when(state.endMs)} onPress={() => setPicking('end')} testID="calendar-form-ends" last />
        </View>
        {canChange ? <Text style={[styles.label, { color: colors.foregroundSubtle }]}>{t('v2.calendarApp.form.calendar')}</Text> : null}
        <View>
          <Row
            label={canChange ? (chosen?.name ?? '') : t('v2.calendarApp.form.calendar')}
            value={canChange ? t('v2.calendarApp.form.change') : (chosen?.name ?? t('v2.calendarApp.form.chooseCalendar'))}
            leading={canChange && chosen !== undefined && colorOf !== undefined ? <View style={[styles.dot, { backgroundColor: colorOf(chosen.id) }]} /> : undefined}
            onPress={editing && !canChange ? undefined : () => setPicking('calendar')}
            testID="calendar-form-calendar"
            last
          />
        </View>
        {canChange && (series || moveConflict !== null) ? (
          <Text style={[styles.note, { color: moveConflict !== null ? colors.danger : colors.foregroundMuted }]} testID={series ? 'calendar-form-series-note' : 'calendar-form-move-note'}>
            {t(moveConflict ?? 'v2.calendarApp.move.seriesNote')}
          </Text>
        ) : null}
        {!editing && writable.length === 0 ? <Text style={[styles.note, { color: colors.foregroundMuted }]}>{t('v2.calendarApp.form.noWritable')}</Text> : null}
        {followed === undefined ? null : (
          <>
            <Text style={[styles.label, { color: colors.foregroundSubtle }]}>{t('v2.calendarApp.form.reminders.title')}</Text>
            {state.allDay ? (
              <View>
                <ToggleRow
                  label={t('v2.calendarApp.form.reminders.allDay')}
                  value={state.allDayReminder ?? true}
                  onValueChange={(on) => setState({ ...state, allDayReminder: on ? (initial.allDayReminder === false ? true : initial.allDayReminder) : false })}
                  switchTestID="calendar-form-allday-reminder"
                  last
                />
              </View>
            ) : (
              <View>
                <ReminderList
                  reminders={shownReminders}
                  onAdd={(minutes) => keepReminders(addReminder(shownReminders, minutes))}
                  onRemove={(minutes) => keepReminders(removeReminder(shownReminders, minutes))}
                  moreRows={state.reminders !== null}
                  testID="calendar-form-reminder"
                />
                {state.reminders !== null ? (
                  <Row label={t('v2.calendarApp.form.reminders.reset')} action onPress={() => setState({ ...state, reminders: null })} testID="calendar-form-reminder-reset" last />
                ) : null}
              </View>
            )}
            <Text style={[styles.note, { color: colors.foregroundMuted }]} testID="calendar-form-reminder-note">
              {reminderNoteKeys(state, followed, reminderPause)
                .map((key) => t(key, { name: chosen?.name ?? t('v2.calendarApp.unknownCalendar') }))
                .join(' ')}
            </Text>
          </>
        )}
        <TextField label={t('v2.calendarApp.form.location')} placeholder={t('v2.calendarApp.form.location')} value={state.location} onChangeText={(location) => setState({ ...state, location })} />
        <TextField label={t('v2.calendarApp.form.notes')} placeholder={t('v2.calendarApp.form.notes')} value={state.notes} onChangeText={(notes) => setState({ ...state, notes })} />
        {hint !== null && state.title.trim() !== '' ? <Text style={[styles.note, { color: colors.danger }]}>{hint}</Text> : null}
        {error !== null ? (
          <Text style={[styles.note, { color: colors.danger }]} testID="calendar-form-error">
            {error}
          </Text>
        ) : null}
        {editing && onDelete !== undefined ? <Button label={t('v2.common.delete')} kind="danger" disabled={saving} busy={deleting} onPress={onDelete} testID="calendar-form-delete" /> : null}
      </ScrollView>
      <View style={styles.actions}>
        <Button label={t('v2.common.cancel')} kind="secondary" grow onPress={onClose} />
        <Button label={t('common.save')} grow disabled={problems.length > 0 || deleting || moveConflict !== null} busy={saving} onPress={() => onSave(state)} testID="calendar-form-save" />
      </View>
      <DateTimeSheet
        visible={picking === 'start'}
        title={t('v2.calendarApp.form.starts')}
        valueMs={state.startMs}
        withTime={!state.allDay}
        locale={locale}
        onConfirm={(ms) => {
          setState(withStart(state, ms))
          setPicking(null)
        }}
        onClose={() => setPicking(null)}
      />
      <DateTimeSheet
        visible={picking === 'end'}
        title={t('v2.calendarApp.form.ends')}
        valueMs={state.endMs}
        withTime={!state.allDay}
        locale={locale}
        onConfirm={(ms) => {
          setState(withEnd(state, ms))
          setPicking(null)
        }}
        onClose={() => setPicking(null)}
      />
      <ActionSheet
        visible={picking === 'calendar'}
        title={t(editing ? 'v2.calendarApp.move.pickTitle' : 'v2.calendarApp.form.calendar')}
        actions={choices.map((calendar) => ({
          id: calendar.id,
          label: calendar.name,
          description: t(SOURCE_KEYS[calendar.source]),
          onPress: () => {
            setState({ ...state, calendarId: calendar.id })
            setPicking(null)
          },
        }))}
        onClose={() => setPicking(null)}
      />
    </SheetModal>
  )
}

const PAUSE_KEYS: Readonly<Record<Exclude<ReminderPause, null>, string>> = {
  off: 'v2.calendarApp.form.reminders.pausedOff',
  muted: 'v2.calendarApp.form.reminders.pausedMuted',
}

/**
 * The sentences under the reminders: whose they are, and whom a change reaches. To a person who gets none now, because they
 * switched them off or muted them, that comes first, and no reminder is called theirs.
 */
function reminderNoteKeys(state: EventFormState, followed: FollowedCalendars, pause: ReminderPause): readonly string[] {
  const follows = followed[state.calendarId ?? '']?.enabled === true
  const paused = follows && pause !== null ? [PAUSE_KEYS[pause]] : []
  if (state.allDay) return [...paused, 'v2.calendarApp.form.reminders.noteAllDay']
  if (state.reminders !== null) return [...paused, 'v2.calendarApp.form.reminders.noteOwn']
  if (!follows) return ['v2.calendarApp.form.reminders.noteNotFollowed']
  return paused.length > 0 ? [...paused, 'v2.calendarApp.form.reminders.noteChange'] : ['v2.calendarApp.form.reminders.noteMine']
}

function problemHint(problems: readonly FormProblem[], t: (key: string) => string): string | null {
  return problems.includes('ends-before-start') ? t('v2.calendarApp.form.endsBeforeStart') : null
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: SPACING.xl, paddingTop: SPACING.xl, gap: SPACING.lg },
  body: { gap: SPACING.lg },
  label: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold, textTransform: 'uppercase' },
  dot: { width: SPACING.lg, height: SPACING.lg, borderRadius: RADIUS.pill },
  note: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular },
  actions: { flexDirection: 'row', gap: SPACING.lg },
})
