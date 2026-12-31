/**
 * MediaPlayerPill — the one pill at the top centre of the picture: the brightness while a drag runs,
 * else what the headphones just did. It never takes a touch.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { useMediaT } from './use-media-t.js'
import type { HeadphonesNotice } from './use-player-headphones.js'

const HEIGHT = 40
const TRACK_WIDTH = 180
/** The height of the player's top bar, which the pill stays under while the controls show. */
const TOP_BAR_HEIGHT = 44

export interface MediaPlayerPillProps {
  /** 0..1 while a brightness drag shows, else null. */
  readonly brightness: number | null
  readonly headphones: HeadphonesNotice | null
  /** The safe-area inset at the top. */
  readonly insetTop: number
  readonly belowBar: boolean
}

export function MediaPlayerPill({
  brightness,
  headphones,
  insetTop,
  belowBar,
}: MediaPlayerPillProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  if (brightness === null && headphones === null) return null
  const top = insetTop + SPACING.md + (belowBar ? TOP_BAR_HEIGHT + SPACING.md : 0)
  return (
    <View pointerEvents="none" style={[styles.row, { top }]}>
      <View
        style={[styles.pill, { backgroundColor: withAlpha(colors.mediaBlack, 0.55) }]}
        testID="media-player-pill"
      >
        {brightness !== null ? (
          <>
            <Icon name="sun" size={20} color={colors.onPicture} />
            <View
              accessibilityLabel={t('media.player.brightness')}
              style={[styles.track, { backgroundColor: withAlpha(colors.onPicture, 0.25) }]}
            >
              <View
                style={[
                  styles.fill,
                  {
                    width: `${Math.round(brightness * 100)}%`,
                    backgroundColor: colors.onPicture,
                  },
                ]}
              />
            </View>
          </>
        ) : (
          <>
            <Icon name="headphones" size={20} color={colors.onPicture} />
            <Text style={[styles.text, { color: colors.onPicture }]} numberOfLines={1}>
              {headphones === 'connected'
                ? t('media.player.headphonesConnected')
                : t('media.player.headphonesDisconnected')}
            </Text>
          </>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: {
    height: HEIGHT,
    maxWidth: '90%',
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  track: { width: TRACK_WIDTH, height: 4, borderRadius: RADIUS.sm, overflow: 'hidden' },
  fill: { height: 4 },
  text: { flexShrink: 1, fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
