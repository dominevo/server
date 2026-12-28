/** FullNotice — no new chat is saved until some are deleted. Nothing is ever deleted by itself. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { PAST } from '../kit-parts.js'
import { accentInk, ICON, RADIUS, SPACING, TYPOGRAPHY } from '../tokens.js'
import { useChatText } from '../use-chat-text.js'

const TINT = 0.14

export function FullNotice({ onChoose }: { readonly onChoose: () => void }): React.JSX.Element {
  const { colors, mode } = useKitTheme()
  const text = useChatText()
  const color = colors.foreground
  return (
    <View
      testID="chat-past-full"
      style={[styles.card, { backgroundColor: PAST?.withAlpha(colors.warning, TINT) }]}
    >
      <Icon name="triangle-alert" size={ICON.lg} color={colors.warning} />
      <View style={styles.words}>
        <Text style={[styles.text, styles.strong, { color }]}>{text('chat.past.full.title')}</Text>
        <Text style={[styles.text, { color }]}>{text('chat.past.full.message')}</Text>
        <Pressable
          testID="chat-past-full-choose"
          accessibilityRole="button"
          hitSlop={SPACING.lg}
          style={styles.action}
          onPress={onChoose}
        >
          <Text style={[styles.text, styles.strong, { color: accentInk(mode, colors) }]}>
            {text('chat.past.choose')}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: SPACING.md,
    borderRadius: RADIUS.xl,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  words: { flex: 1 },
  text: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
  strong: { fontWeight: TYPOGRAPHY.weight.medium },
  action: { alignSelf: 'flex-start' },
})
