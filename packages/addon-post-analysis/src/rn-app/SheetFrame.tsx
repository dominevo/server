/**
 * SheetFrame — the one bottom sheet every Notifications detail uses: the kit's picker sheet with a title, a
 * subtitle and the close button, over a scrolling body.
 */
import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Icon, PickerSheet, useKitTheme, KitScreenScroll } from '@dominevo/viewer-kit'
import { ChevronLeft } from './ui/glyphs.js'
import { RADIUS, SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function SheetFrame({
  title,
  subtitle,
  onClose,
  testID,
  onBack,
  footer,
  headerActions,
  children,
}: {
  readonly title: string
  readonly subtitle?: string
  readonly onClose: () => void
  readonly testID: string
  /** A page inside the sheet: shows a back button next to close. */
  readonly onBack?: () => void
  /** Pinned under the scrolling body, so a Save bar is always reachable. */
  readonly footer?: React.ReactNode
  /** Buttons before back / close (the entry's menu). */
  readonly headerActions?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  return (
    <PickerSheet
      title={title}
      {...(subtitle === undefined ? {} : { subtitle })}
      testID={testID}
      onClose={onClose}
      headerRight={
        <View style={styles.headerButtons}>
          {headerActions}
          {onBack === undefined ? null : (
            <Pressable
              onPress={onBack}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t('app.back')}
              style={[styles.close, { backgroundColor: colors.surface }]}
            >
              <ChevronLeft size={18} color={colors.foreground} />
            </Pressable>
          )}
          <Pressable
            onPress={onClose}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t('app.close')}
            style={[styles.close, { backgroundColor: colors.surface }]}
          >
            <Icon name="x" size={18} color={colors.foreground} />
          </Pressable>
        </View>
      }
    >
      <KitScreenScroll contentContainerStyle={styles.content}>
        <View style={styles.stack}>{children}</View>
      </KitScreenScroll>
      {footer === undefined ? null : (
        <View
          style={[
            styles.footer,
            { borderTopColor: colors.border, backgroundColor: colors.background },
          ]}
        >
          {footer}
        </View>
      )}
    </PickerSheet>
  )
}

const styles = StyleSheet.create({
  content: { padding: SPACING.xl },
  stack: { gap: SPACING['2xl'] },
  headerButtons: { flexDirection: 'row', gap: SPACING.md },
  footer: { padding: SPACING.xl, borderTopWidth: 1 },
  close: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
