/**
 * PasteBar — the sticky bar on a host's Files after files were copied on another host: "N items from <host>"
 * and Paste here. It sits in the flow under the list (never over it), so the last row stays reachable.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton } from './NetUi.js'
import type { PasteBar as PasteBarState } from './net-clipboard.js'
import { CONTROL, SPACING, TYPOGRAPHY } from './net-tokens.js'
import { useNetT } from './use-net-t.js'

export function PasteBar({
  bar,
  busy,
  onPaste,
  onClear,
}: {
  readonly bar: Extract<PasteBarState, { readonly kind: 'ready' }>
  readonly busy: boolean
  readonly onPaste: () => void
  readonly onClear: () => void
}): React.JSX.Element {
  const t = useNetT()
  const { colors } = useKitTheme()
  return (
    <View
      style={[styles.bar, { backgroundColor: colors.surface, borderTopColor: colors.border }]}
      testID="net-paste-bar"
    >
      <Text style={[styles.text, { color: colors.foreground }]} numberOfLines={2}>
        {t(`net.paste.${bar.operation}`, { count: bar.count, host: bar.hostLabel })}
      </Text>
      <ActionButton
        label={t('net.paste.action')}
        icon="download"
        tone="primary"
        disabled={busy}
        onPress={onPaste}
      />
      <Pressable
        onPress={onClear}
        accessibilityRole="button"
        accessibilityLabel={t('net.paste.clear')}
        style={styles.clear}
      >
        <Icon name="x" size={16} color={colors.foregroundMuted} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  text: { flex: 1, fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  clear: { width: CONTROL.md, height: CONTROL.md, alignItems: 'center', justifyContent: 'center' },
})
