/** ListNotice — what the list of the chats has to say above itself, with what the person can do about it. */
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { PAST } from '../kit-parts.js'
import { accentInk, ICON, RADIUS, SPACING, TYPOGRAPHY } from '../tokens.js'

const TINT = 0.14

export interface ListNoticeProps {
  readonly testID: string
  readonly title: string
  readonly message: string
  /** `null`: there is nothing to do here. */
  readonly action: { readonly label: string; readonly onPress: () => void } | null
}

export function ListNotice(props: ListNoticeProps): React.JSX.Element {
  const { testID, title, message, action } = props
  const { colors, mode } = useKitTheme()
  const color = colors.foreground
  return (
    <View
      testID={testID}
      style={[styles.card, { backgroundColor: PAST?.withAlpha(colors.warning, TINT) }]}
    >
      <Icon name="triangle-alert" size={ICON.lg} color={colors.warning} />
      <View style={styles.words}>
        <Text style={[styles.text, styles.strong, { color }]}>{title}</Text>
        <Text style={[styles.text, { color }]}>{message}</Text>
        {action === null ? null : (
          <Pressable
            testID={`${testID}-action`}
            accessibilityRole="button"
            hitSlop={SPACING.lg}
            style={styles.action}
            onPress={action.onPress}
          >
            <Text style={[styles.text, styles.strong, { color: accentInk(mode, colors) }]}>
              {action.label}
            </Text>
          </Pressable>
        )}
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
