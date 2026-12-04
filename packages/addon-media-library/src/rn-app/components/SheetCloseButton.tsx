/**
 * SheetCloseButton — the round close button in the header of a media picker sheet. The kit's
 * picker sheet requires a header action but does not export its button, so the same round
 * surface button is drawn here from the theme tokens.
 */
import React from 'react'
import { Pressable, StyleSheet } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

const SIZE = 36

export interface SheetCloseButtonProps {
  readonly onPress: () => void
}

export function SheetCloseButton({ onPress }: SheetCloseButtonProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={t('media.common.close')}
      style={[styles.button, { backgroundColor: colors.surface }]}
    >
      <Icon name="x" size={18} color={colors.foreground} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    width: SIZE,
    height: SIZE,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
