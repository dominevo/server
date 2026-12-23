/**
 * InboxSelectBar — multi-select of the History (planning#1426): the bar above the list ("N selected", Cancel,
 * All) and the bar below it (Mark read / Mark unread, Delete).
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton } from './NcUi.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function InboxSelectBar({
  count,
  onCancel,
  onAll,
}: {
  readonly count: number
  readonly onCancel: () => void
  readonly onAll: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  return (
    <View
      style={[styles.top, { borderBottomColor: colors.borderSubtle }]}
      testID="nc-inbox-select-bar"
    >
      <Pressable onPress={onCancel} accessibilityRole="button" hitSlop={10}>
        <Text style={[styles.link, { color: colors.primary }]}>{t('app.inbox.cancel')}</Text>
      </Pressable>
      <Text style={[styles.count, { color: colors.foreground }]}>
        {t('app.inbox.selected', { count })}
      </Text>
      <Pressable onPress={onAll} accessibilityRole="button" hitSlop={10}>
        <Text style={[styles.link, { color: colors.primary }]}>{t('app.inbox.selectAll')}</Text>
      </Pressable>
    </View>
  )
}

export function InboxSelectActions({
  disabled,
  anyUnread,
  onMark,
  onDelete,
}: {
  readonly disabled: boolean
  readonly anyUnread: boolean
  readonly onMark: (read: boolean) => void
  readonly onDelete: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  return (
    <View
      style={[
        styles.bottom,
        { borderBottomColor: colors.borderSubtle, backgroundColor: colors.backgroundElevated },
      ]}
      testID="nc-inbox-select-actions"
    >
      <View style={styles.grow}>
        <ActionButton
          label={anyUnread ? t('app.inbox.markRead') : t('app.inbox.markUnread')}
          icon={anyUnread ? 'mail-open' : 'mail'}
          disabled={disabled}
          onPress={() => onMark(anyUnread)}
        />
      </View>
      <View style={styles.grow}>
        <ActionButton
          label={t('app.inbox.delete')}
          icon="trash"
          tone="danger"
          disabled={disabled}
          onPress={onDelete}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SCREEN_GUTTER,
    paddingVertical: SPACING.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  count: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  link: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  bottom: {
    flexDirection: 'row',
    gap: SPACING.lg,
    paddingHorizontal: SCREEN_GUTTER,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  grow: { flex: 1 },
})
