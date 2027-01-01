/**
 * MediaPlayerDock — the buttons under the seek bar of a touch screen: an icon, the name and what is
 * chosen now. One row where the window is wide; in an upright one the first button takes the first
 * row and the others share the next.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import type { PlayerAction } from './MediaPlayerControls.js'
import { DOCK_BUTTON_HEIGHT } from './media-player-facts.js'

const CARD = 0.12

export interface MediaPlayerDockProps {
  readonly actions: readonly PlayerAction[]
  readonly upright: boolean
}

export function MediaPlayerDock({ actions, upright }: MediaPlayerDockProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = { color: colors.onPicture }
  return (
    <View style={[styles.dock, upright ? styles.wrap : null]} testID="media-player-actions">
      {actions.map((action, at) => (
        <Pressable
          key={action.id}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          onPress={action.onPress}
          testID={`media-player-${action.id}`}
          style={[
            styles.card,
            upright ? (at === 0 ? styles.whole : styles.half) : styles.even,
            { backgroundColor: withAlpha(colors.onPicture, CARD) },
          ]}
        >
          {action.icon === undefined ? null : (
            <Icon name={action.icon} size={20} color={colors.onPicture} />
          )}
          <View style={styles.words}>
            <Text style={[styles.name, ink]} numberOfLines={1}>
              {action.caption ?? action.label}
            </Text>
            {action.value === undefined || action.value === '' ? null : (
              <Text style={[styles.value, ink]} numberOfLines={1}>
                {action.value}
              </Text>
            )}
          </View>
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  dock: { flexDirection: 'row', gap: SPACING.md },
  wrap: { flexWrap: 'wrap' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    height: DOCK_BUTTON_HEIGHT,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.lg,
  },
  even: { flex: 1 },
  whole: { width: '100%' },
  half: { flexGrow: 1, flexBasis: '40%' },
  words: { flexShrink: 1 },
  name: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
  value: { fontSize: TYPOGRAPHY.size.xs, opacity: 0.75 },
})
