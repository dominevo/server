/** CodeBox — a block of code: its language and Copy above it, long lines scroll sideways. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Cursor } from '../Cursor.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from '../tokens.js'
import { useChatText } from '../use-chat-text.js'
import type { CodeBlock } from './blocks.js'
import { CODE_TEXT } from './look.js'
import { useMarkupActions, useSpokenActions } from './markup-actions.js'

export function CodeBox({ language, code, open }: CodeBlock): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const { onCopy } = useMarkupActions()
  const spoken = language === '' ? text('chat.code') : text('chat.codeIn', { language })
  return (
    <View
      testID="markup-code"
      style={[
        styles.box,
        { borderColor: colors.border, backgroundColor: colors.backgroundElevated },
      ]}
    >
      <View style={[styles.head, { borderColor: colors.border }]}>
        {/* Said with the code itself. */}
        <Text
          aria-hidden
          numberOfLines={1}
          style={[styles.language, { color: colors.foregroundMuted }]}
        >
          {language}
        </Text>
        {open ? null : (
          <Pressable
            testID="markup-code-copy"
            accessibilityRole="button"
            hitSlop={SPACING.lg}
            style={styles.copy}
            onPress={() => onCopy(code)}
          >
            <Icon name="copy" size={ICON.sm} color={colors.foregroundMuted} />
            <Text style={[styles.label, { color: colors.foregroundMuted }]}>
              {text('chat.copy')}
            </Text>
          </Pressable>
        )}
      </View>
      {/* scroll-inset-ok: a line of code, sideways inside its box */}
      <ScrollView horizontal contentContainerStyle={styles.code}>
        <Text
          {...useSpokenActions()}
          accessibilityLabel={`${spoken}\n${code}`}
          style={[CODE_TEXT, { color: colors.foreground }]}
        >
          {code}
          {open ? <Cursor /> : null}
        </Text>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: RADIUS.lg, overflow: 'hidden' },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.lg,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
  },
  language: { flexShrink: 1, fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl + SPACING.sm },
  copy: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  label: { fontSize: TYPOGRAPHY.size.sm },
  code: { paddingHorizontal: SPACING.lg, paddingVertical: SPACING.lg },
})
