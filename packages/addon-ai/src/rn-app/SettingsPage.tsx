/** SettingsPage — one page of the settings, over the chat: its bar, what it holds, and a button that stays at the end. */
import { KitScreenScroll, ScreenToolbar, useHostBack, useKitTheme } from '@dominevo/viewer-kit'
import React, { type ReactNode, useRef } from 'react'
import { StyleSheet, View, type ViewHandle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { COLUMN_WIDTH, SCREEN_GUTTER, SPACING } from './tokens.js'
import { useKeyboardOverlap } from './use-keyboard-overlap.js'

export interface SettingsPageProps {
  readonly testID: string
  readonly title: string
  readonly onBack: () => void
  /** Always in sight, above the keyboard. */
  readonly foot?: ReactNode
  readonly children: ReactNode
}

export function SettingsPage(props: SettingsPageProps): React.JSX.Element {
  const { testID, title, onBack, foot, children } = props
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const root = useRef<ViewHandle | null>(null)
  const keyboard = useKeyboardOverlap(root)
  useHostBack(() => {
    onBack()
    return true
  })
  return (
    <View
      ref={root}
      testID={testID}
      style={[styles.root, { backgroundColor: colors.background, paddingBottom: keyboard }]}
    >
      <ScreenToolbar title={title} onBack={onBack} actions={[]} />
      <KitScreenScroll
        testID={`${testID}-scroll`}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {children}
      </KitScreenScroll>
      {foot === undefined ? null : (
        <View
          style={[
            styles.foot,
            {
              borderColor: colors.border,
              paddingBottom: (keyboard > 0 ? 0 : insets.bottom) + SPACING.lg,
            },
          ]}
        >
          <View style={styles.column}>{foot}</View>
        </View>
      )}
    </View>
  )
}

const COLUMN = { width: '100%', maxWidth: COLUMN_WIDTH, alignSelf: 'center' } as const

const styles = StyleSheet.create({
  root: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
  scroll: { flex: 1 },
  content: { ...COLUMN, padding: SCREEN_GUTTER, paddingTop: SPACING.lg, gap: SPACING.xl },
  foot: { borderTopWidth: 1, paddingTop: SPACING.lg },
  column: { ...COLUMN, paddingHorizontal: SCREEN_GUTTER },
})
