/** NewChat — a chat without a message yet: three ways to begin, and that nothing of it is kept. */
import { SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { CONTROL, MESSAGE_TEXT, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

const SUGGESTIONS = ['chat.suggest.write', 'chat.suggest.explain', 'chat.suggest.ideas'] as const

export interface NewChatProps {
  /** Nobody has said yet who answers. */
  readonly loading: boolean
  /** The suggestion goes into the field; the person finishes and sends it. */
  readonly onPick: (text: string) => void
}

export function NewChat({ loading, onPick }: NewChatProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  return (
    <View style={styles.root}>
      {SUGGESTIONS.map((key) =>
        loading ? (
          <SkeletonBox key={key} style={[styles.card, styles.skeleton]} />
        ) : (
          <Pressable
            key={key}
            testID={key}
            accessibilityRole="button"
            style={[styles.card, { backgroundColor: colors.backgroundElevated }]}
            onPress={() => onPick(text(key))}
          >
            <Text style={[MESSAGE_TEXT, { color: colors.foreground }]}>{text(key)}</Text>
          </Pressable>
        ),
      )}
      <Text style={[styles.kept, { color: colors.foregroundMuted }]}>{text('chat.notKept')}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flexGrow: 1, justifyContent: 'flex-end', gap: SPACING.md },
  card: {
    minHeight: CONTROL.lg,
    justifyContent: 'center',
    borderRadius: RADIUS.xl,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.lg,
  },
  // The kit's box fills its parent unless it is told to take part in the layout.
  skeleton: { position: 'relative', height: MESSAGE_TEXT.lineHeight + 2 * SPACING.lg },
  kept: { marginTop: SPACING.xl, textAlign: 'center', fontSize: TYPOGRAPHY.size.sm },
})
