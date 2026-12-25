/**
 * NotificationsScreen — the person's own calendar notifications: whether event reminders arrive, when the reminder of
 * an all-day event arrives, on which devices, a mute, and the calendars they follow. The "Notifications"
 * section of the bottom bar; a calendar's row opens that calendar's own page (`NotifyCalendarScreen`).
 *
 * Every value on the page is the hub's confirmed one (`calendar-notify-context`). An answer that has not come draws
 * placeholders, a failed read says so and offers to try again, and a failed change is said in a line at the top.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { EmptyState, KitScreenScroll, ScreenToolbar, Section, SkeletonBox, ToggleRow, useKitTheme } from '@dominevo/viewer-kit'
import { useNavigation } from '@react-navigation/native'
import { ActionSheet, ErrorState, Row, Selector, useDateLocale } from './kit-parts.js'
import { AllDayTimeSheet } from './AllDayTimeSheet.js'
import { CalendarNoticeLine } from './CalendarNoticeLine.js'
import type { CalendarNavigation } from './CalendarScreen.js'
import { NotifyCalendarsCard } from './NotifyCalendarsCard.js'
import { useCalendarNotifyPage, type CalendarNotify } from './calendar-notify-context.js'
import { allDayTimePatch, allDayTimeText, destinationsPatch, destinationsShown, muteChoices, mutePatch, muteText, nothingSentOf, sameIds, type MuteChoice, type NothingSent } from './calendar-notify-model.js'
import type { CalendarNotificationsAnswer } from './calendar-types.js'
import { CONTROL, RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'

/** The page is a column of cards: on a wide window it keeps a readable width, centred. */
export const NOTIFY_COLUMN_WIDTH = 560

const MUTE_CHOICE_KEYS: Readonly<Record<MuteChoice, string>> = {
  off: 'v2.calendarApp.notify.mute.choice.off',
  hour: 'v2.calendarApp.notify.mute.choice.hour',
  tomorrow: 'v2.calendarApp.notify.mute.choice.tomorrow',
  open: 'v2.calendarApp.notify.mute.choice.open',
}

const NOTHING_SENT_KEYS: Readonly<Record<NothingSent, string>> = {
  'none-chosen': 'v2.calendarApp.notify.nothingSent.noneChosen',
  'none-chosen-none-listed': 'v2.calendarApp.notify.nothingSent.noneChosenNoneListed',
  'all-unavailable': 'v2.calendarApp.notify.nothingSent.allUnavailable',
  'no-device': 'v2.calendarApp.notify.nothingSent.noDevice',
}

export function NotificationsScreen(): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const navigation = useNavigation<CalendarNavigation>()
  const notify = useCalendarNotifyPage()
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar title={t('v2.calendarApp.notify.title')} />
      {notify.answer !== null ? (
        <KitScreenScroll contentContainerStyle={styles.content}>
          <View style={styles.column}>
            <NotifySaveFailedLine notify={notify} />
            <NotifySettingsCard notify={notify} answer={notify.answer} />
            <NotifyCalendarsCard
              notify={notify}
              answer={notify.answer}
              onOpen={(calendarId) => {
                notify.openCalendar(calendarId)
                navigation.navigate('NotifyCalendar')
              }}
            />
          </View>
        </KitScreenScroll>
      ) : notify.read === 'failed' ? (
        <ErrorState title={t('v2.calendarApp.notify.error.title')} body={t('v2.calendarApp.error.body')} onRetry={notify.retry} />
      ) : notify.read === 'absent' ? (
        <EmptyState icon="bell" title={t('v2.calendarApp.notify.absent.title')} body={t('v2.calendarApp.notify.absent.body')} />
      ) : (
        <View style={styles.content} testID="calendar-notify-loading">
          <View style={styles.column}>
            <SkeletonBox style={styles.skeletonCard} />
            <SkeletonBox style={styles.skeletonCard} />
          </View>
        </View>
      )}
    </View>
  )
}

/** The line that says the last change did not go through; what the page shows under it is what the hub holds. */
export function NotifySaveFailedLine({ notify }: { readonly notify: CalendarNotify }): React.JSX.Element | null {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  if (!notify.saveFailed) return null
  return (
    <Text style={[styles.failed, { color: colors.danger }]} testID="calendar-notify-save-failed">
      {t('v2.calendarApp.notify.saveFailed')}
    </Text>
  )
}

interface NotifyCardProps {
  readonly notify: CalendarNotify
  readonly answer: CalendarNotificationsAnswer
}

/** One device in the picker; `detail` says that it is switched off. */
interface DestinationRow {
  readonly value: string
  readonly label: string
  readonly detail?: string
}

type Picking = 'allDay' | 'destinations' | 'mute' | null

function NotifySettingsCard({ notify, answer }: NotifyCardProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const locale = useDateLocale()
  const [picking, setPicking] = useState<Picking>(null)
  const [openedDestinations, setOpenedDestinations] = useState<readonly string[]>([])
  const [stagedDestinations, setStagedDestinations] = useState<readonly string[]>([])
  const { settings, destinationOptions, knownDestinations } = answer
  const destinationRow = (value: string, label: string, off: boolean): DestinationRow => ({ value, label, ...(off ? { detail: t('v2.calendarApp.notify.destinations.off') } : {}) })
  const nowMs = Date.now()
  const destinations = destinationsShown(settings.destinationIds, knownDestinations, destinationOptions)
  const hasDestinations = destinationOptions !== null && destinationOptions.length > 0
  // A saved device that is not offered can still be removed, so the row opens for it too.
  const canPickDestinations = hasDestinations || destinations.length > 0
  const nothingSent = nothingSentOf(settings, knownDestinations, destinationOptions)
  const hasChosenDevice = destinations.some((device) => device.state === 'on' || device.state === 'off')
  const uncertain = destinations.some((device) => device.state === 'unread') || (destinationOptions === null && !hasChosenDevice)
  const answeredHint = hasDestinations || hasChosenDevice ? 'v2.calendarApp.notify.destinations.hint' : 'v2.calendarApp.notify.destinations.none'
  const destinationsHint = uncertain ? 'v2.calendarApp.notify.destinations.partial' : answeredHint
  const offered = destinationOptions ?? []
  const destinationRows = [
    ...offered.map((option) => {
      const state = destinations.find((device) => device.id === option.id)?.state
      // What the hub says of the saved choice is the newer word; a device not chosen yet has only its option.
      return destinationRow(option.id, option.label, state === 'on' ? false : state === 'off' || option.enabled === false)
    }),
    ...destinations
      .filter((device) => !offered.some((option) => option.id === device.id))
      .map((device) => destinationRow(device.id, device.label ?? t(device.state === 'gone' ? 'v2.calendarApp.notify.destinations.unavailable' : 'v2.calendarApp.notify.destinations.unread'), device.state === 'off')),
  ]
  const openDestinations = (): void => {
    setOpenedDestinations(settings.destinationIds)
    setStagedDestinations(settings.destinationIds)
    setPicking('destinations')
  }
  const closeDestinations = (): void => {
    setPicking(null)
    // Closed as it opened: nothing to send, so no control waits either.
    if (sameIds(openedDestinations, stagedDestinations)) return
    void notify.save((newest) => destinationsPatch(newest.settings, openedDestinations, stagedDestinations))
  }
  return (
    <>
      {nothingSent === null ? null : (
        <CalendarNoticeLine
          tone={colors.warning}
          text={t(NOTHING_SENT_KEYS[nothingSent])}
          onPress={canPickDestinations ? openDestinations : undefined}
          card
          testID="calendar-notify-nothing-sent"
        />
      )}
      {/* save-discard: the person's own notification switches act at once, one hub write per change, as on the phone's own settings; the page shows only what the hub confirmed */}
      <Section>
        <ToggleRow
          label={t('v2.calendarApp.notify.reminders.label')}
          value={settings.remindersEnabled}
          onValueChange={(remindersEnabled) => void notify.save((newest) => (newest.settings.remindersEnabled === remindersEnabled ? null : { remindersEnabled }))}
          haptic="action"
          switchTestID="calendar-notify-reminders"
        />
        <Row
          label={t('v2.calendarApp.notify.allDay.label')}
          description={t('v2.calendarApp.notify.allDay.hint')}
          value={allDayTimeText(settings.allDayTime, locale, t)}
          onPress={() => setPicking('allDay')}
          testID="calendar-notify-allday"
        />
        <Row
          label={t('v2.calendarApp.notify.destinations.label')}
          description={t(destinationsHint)}
          value={canPickDestinations ? (destinations.length === 0 ? t('v2.calendarApp.notify.destinations.empty') : String(destinations.length)) : undefined}
          onPress={canPickDestinations ? openDestinations : undefined}
          testID="calendar-notify-destinations"
        />
        <Row
          label={t('v2.calendarApp.notify.mute.label')}
          description={t('v2.calendarApp.notify.mute.hint')}
          value={muteText(settings.mute, nowMs, locale, t)}
          onPress={() => setPicking('mute')}
          testID="calendar-notify-mute"
          last
        />
      </Section>
      <AllDayTimeSheet
        visible={picking === 'allDay'}
        value={settings.allDayTime}
        onConfirm={(allDayTime) => {
          setPicking(null)
          void notify.save((newest) => allDayTimePatch(newest.settings, allDayTime))
        }}
        onClose={() => setPicking(null)}
      />
      {/* The ticks are staged: closing the sheet sends them, once, when they differ from what the hub holds. */}
      <Selector
        kind="multi"
        label={t('v2.calendarApp.notify.destinations.label')}
        options={destinationRows}
        value={stagedDestinations}
        onChange={setStagedDestinations}
        emptyMeans="none"
        trigger="none"
        open={picking === 'destinations'}
        onOpenChange={(open) => (open ? setPicking('destinations') : closeDestinations())}
        testID="calendar-notify-destinations-sheet"
      />
      <ActionSheet
        visible={picking === 'mute'}
        title={t('v2.calendarApp.notify.mute.label')}
        actions={muteChoices(settings.mute, nowMs).map((choice) => ({
          id: choice,
          label: t(MUTE_CHOICE_KEYS[choice]),
          onPress: () => {
            setPicking(null)
            const patch = mutePatch(choice, Date.now())
            void notify.save(() => patch)
          },
        }))}
        onClose={() => setPicking(null)}
      />
    </>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg, paddingBottom: SPACING['3xl'] },
  column: { width: '100%', maxWidth: NOTIFY_COLUMN_WIDTH, alignSelf: 'center', gap: SPACING.lg },
  failed: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  skeletonCard: { height: CONTROL.lg * 4, borderRadius: RADIUS.xl },
})
