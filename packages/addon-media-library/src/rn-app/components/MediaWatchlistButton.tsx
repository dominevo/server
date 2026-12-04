/**
 * MediaWatchlistButton — the "My list" toggle beside the Play button of a
 * series or movie: "+ My list" to add, "✓ In my list" once it is on the list.
 */
import React from 'react'
import { Pressable, StyleSheet, Text } from 'react-native'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { Icon, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from '../use-media-t.js'

export interface MediaWatchlistButtonProps {
  readonly on: boolean
  /** Asked for the state the press wants: `true` adds, `false` removes. */
  readonly onToggle: (next: boolean) => void
}

export function MediaWatchlistButton({
  on,
  onToggle,
}: MediaWatchlistButtonProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const glyph = on ? 'check' : 'plus'
  const label = t(on ? 'media.watchlist.in' : 'media.watchlist.add')
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      testID="media-watchlist-button"
      style={[styles.button, { borderColor: on ? colors.primary : colors.border }]}
      onPress={() => {
        haptics.tap()
        onToggle(!on)
      }}
    >
      <Icon name={glyph} size={18} color={on ? colors.primary : colors.foreground} />
      <Text
        style={[styles.text, { color: on ? colors.primary : colors.foreground }]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: {
    height: 48,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
  },
  text: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
