/**
 * SheetFrame — the one bottom sheet every CCU detail uses: the kit's picker sheet with a title, a
 * subtitle and the close button, over a scrolling body.
 */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Icon, PickerSheet, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING } from './ccu-tokens.js'
import { useCcuT } from './use-ccu-t.js'

export function SheetFrame({
  title,
  subtitle,
  onClose,
  testID,
  children,
}: {
  readonly title: string
  readonly subtitle?: string
  readonly onClose: () => void
  readonly testID: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useCcuT()
  return (
    <PickerSheet
      title={title}
      {...(subtitle === undefined ? {} : { subtitle })}
      testID={testID}
      onClose={onClose}
      headerRight={
        <Pressable
          onPress={onClose}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={t('app.close')}
          style={[styles.close, { backgroundColor: colors.surface }]}
        >
          <Icon name="x" size={18} color={colors.foreground} />
        </Pressable>
      }
    >
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.stack}>{children}</View>
      </ScrollView>
    </PickerSheet>
  )
}

const styles = StyleSheet.create({
  content: { padding: SPACING.xl },
  stack: { gap: SPACING['2xl'] },
  close: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
