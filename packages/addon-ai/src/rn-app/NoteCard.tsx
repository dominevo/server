/** NoteCard — why an answer is not there, and the one thing to do about it. */
import { useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { Note, NoteAction } from './chat-notes.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { sentence, useChatText } from './use-chat-text.js'
import { useDeviceNoun } from './use-device-noun.js'

const LABELS: Readonly<Record<NoteAction, string>> = {
  retry: 'chat.retry',
  settings: 'chat.settings',
  who: 'chat.pick.change',
}

export interface NoteCardProps {
  readonly note: Note
  /** Absent: the note is only read (an older answer, whose question is no longer the last). */
  readonly onAction?: (action: NoteAction) => void
  readonly testID: string
}

export function NoteCard({ note, onAction, testID }: NoteCardProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const device = useDeviceNoun()
  const { action } = note
  const color = colors.foreground
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: colors.backgroundElevated }]}>
      <Text style={[styles.text, { color }]}>
        {sentence(text(note.key, { device, ...note.vars }))}
      </Text>
      {note.nextKey === undefined ? null : (
        <Text style={[styles.text, { color }]}>{text(note.nextKey)}</Text>
      )}
      {action === null || onAction === undefined ? null : (
        <Pressable
          testID={`${testID}-action`}
          accessibilityRole="button"
          hitSlop={SPACING.lg}
          style={styles.action}
          onPress={() => onAction(action)}
        >
          <Text style={[styles.text, styles.actionText, { color: colors.primary }]}>
            {text(LABELS[action])}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.xl,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
    gap: SPACING.md,
  },
  text: { fontSize: TYPOGRAPHY.size.md, lineHeight: TYPOGRAPHY.size.xl },
  action: { alignSelf: 'flex-start' },
  actionText: { fontWeight: TYPOGRAPHY.weight.medium },
})
