/**
 * MediaPlayerSidePanel — the subtitle choices beside the picture on a wide window, so the film and
 * the text stay in sight while their look is changed.
 */
import React, { useEffect } from 'react'
import { BackHandler, Platform, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKitTheme } from '@dominevo/viewer-kit'
import { SheetCloseButton } from './components/SheetCloseButton.js'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useLatest } from './use-latest.js'

const PANEL_MAX = 400
const PANEL_SHARE = 0.5

/** How wide the panel is in this window; 0 where it is a sheet instead (an upright one). */
export function sidePanelWidth(window: {
  readonly width: number
  readonly height: number
}): number {
  if (window.width <= window.height) return 0
  return Math.min(PANEL_MAX, Math.round(window.width * PANEL_SHARE))
}

export interface MediaPlayerSidePanelProps {
  readonly width: number
  readonly title: string
  readonly testID: string
  readonly onClose: () => void
  readonly children: React.ReactNode
}

export function MediaPlayerSidePanel({
  width,
  title,
  testID,
  onClose,
  children,
}: MediaPlayerSidePanelProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  // Android's Back closes the panel, not the film behind it.
  const close = useLatest(onClose)
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close()
      return true
    })
    return () => back.remove()
  }, [close])
  return (
    <View
      testID={testID}
      style={[
        styles.panel,
        {
          width: width + insets.right,
          paddingRight: insets.right,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          backgroundColor: colors.backgroundElevated,
        },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.foreground }]}>{title}</Text>
        <SheetCloseButton onPress={onClose} />
      </View>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  panel: { position: 'absolute', top: 0, right: 0, bottom: 0 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.lg,
  },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
})
