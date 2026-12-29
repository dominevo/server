/** UnsavedNotice — a choice the hub did not keep, above the settings, and the way to try again where it can help. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Button } from './kit-parts.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useChatText } from './use-chat-text.js'

export interface UnsavedNoticeProps {
  readonly message: string
  /** `null`: trying again would change nothing. */
  readonly onRetry: (() => void) | null
}

export function UnsavedNotice({ message, onRetry }: UnsavedNoticeProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  return (
    <View
      testID="chat-usual-unsaved"
      aria-live="polite"
      style={[
        styles.card,
        { backgroundColor: colors.backgroundElevated, borderColor: colors.danger },
      ]}
    >
      <Icon name="circle-alert" size={ICON.lg} color={colors.danger} />
      <Text style={[styles.text, { color: colors.foreground }]}>{message}</Text>
      {onRetry === null ? null : (
        <Button
          testID="chat-usual-retry"
          kind="secondary"
          label={text('chat.retry')}
          onPress={onRetry}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  text: { flex: 1, fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
})
