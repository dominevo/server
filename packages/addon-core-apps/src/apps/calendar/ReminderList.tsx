/**
 * ReminderList — the reminders of a calendar or of an event as rows of one card: each with a button that removes it,
 * and an "add" row that offers the notices not in the list yet. It holds nothing: it tells the owner which notice was
 * added or removed, never the list it would make, so the owner applies it to the newest list it has (a calendar's page)
 * or to its draft (the event form).
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { ActionSheet, ICON, Row, SheetIconButton } from './kit-parts.js'
import { reminderChoices, reminderLabel, sortedReminders } from './calendar-notify-model.js'
import type { CalendarReminder } from './calendar-types.js'
import { SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'

export interface ReminderListProps {
  readonly reminders: readonly CalendarReminder[]
  /** A change is being saved: the rows wait. */
  readonly disabled?: boolean
  readonly onAdd: (minutesBefore: number) => void
  readonly onRemove: (minutesBefore: number) => void
  /** The owner draws more rows under the list in the same card: the last row here keeps its hairline. */
  readonly moreRows?: boolean
  /** Prefix of the rows' test ids. */
  readonly testID: string
}

export function ReminderList({ reminders, disabled = false, onAdd, onRemove, moreRows = false, testID }: ReminderListProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const [adding, setAdding] = useState(false)
  const choices = reminderChoices(reminders)
  const shown = sortedReminders(reminders)
  return (
    <>
      {shown.map((reminder, index) => {
        const label = reminderLabel(reminder.minutesBefore, t)
        return (
          <Row
            key={reminder.minutesBefore}
            label={label}
            last={index === shown.length - 1 && choices.length === 0 && !moreRows}
            testID={`${testID}-${reminder.minutesBefore}`}
            right={
              <SheetIconButton
                icon="x"
                label={t('v2.calendarApp.notify.reminder.remove', { reminder: label })}
                disabled={disabled}
                onPress={() => onRemove(reminder.minutesBefore)}
                testID={`${testID}-remove-${reminder.minutesBefore}`}
              />
            }
          />
        )
      })}
      {choices.length > 0 ? (
        <Row
          // The kit's row has no accent label: icon and text are both its leading part, in the primary colour.
          label=""
          leading={
            <View style={styles.add}>
              <Icon name="plus" size={ICON.lg} color={disabled ? colors.foregroundSubtle : colors.primary} />
              <Text style={[styles.addLabel, { color: disabled ? colors.foregroundSubtle : colors.primary }]}>{t('v2.calendarApp.notify.reminder.add')}</Text>
            </View>
          }
          action
          disabled={disabled}
          onPress={() => setAdding(true)}
          testID={`${testID}-add`}
          last={!moreRows}
        />
      ) : null}
      <ActionSheet
        visible={adding}
        title={t('v2.calendarApp.notify.reminder.add')}
        actions={choices.map((minutes) => ({
          id: String(minutes),
          label: reminderLabel(minutes, t),
          onPress: () => {
            setAdding(false)
            onAdd(minutes)
          },
        }))}
        onClose={() => setAdding(false)}
      />
    </>
  )
}

const styles = StyleSheet.create({
  add: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  addLabel: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.regular },
})
