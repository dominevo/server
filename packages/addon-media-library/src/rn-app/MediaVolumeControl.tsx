/**
 * MediaVolumeControl — the volume of a computer's player: the mute button and a short slider, in
 * the bottom row. On a phone or tablet the volume is the device's own (the side swipe).
 */
import React, { useMemo, useRef } from 'react'
import { PanResponder, Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import { RADIUS, SPACING, withAlpha } from './media-tokens.js'
import { volumeIcon } from './media-player-keys.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

const HIT = 44
const TRACK_WIDTH = 110
const TRACK_HEIGHT = 4
const THUMB = 12

export interface MediaVolumeControlProps {
  /** 0..1. */
  readonly level: number
  readonly muted: boolean
  readonly onLevel: (level: number) => void
  readonly onToggleMute: () => void
}

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

export function MediaVolumeControl({
  level,
  muted,
  onLevel,
  onToggleMute,
}: MediaVolumeControlProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const width = useRef(TRACK_WIDTH)
  const latest = useRef(onLevel)
  latest.current = onLevel
  const responder = useMemo(() => {
    let start = 0
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        start = clamp(e.nativeEvent.locationX / width.current)
        latest.current(start)
      },
      onPanResponderMove: (_e, g) => latest.current(clamp(start + g.dx / width.current)),
    })
  }, [])
  const onLayout = (e: LayoutChangeEvent): void => {
    if (e.nativeEvent.layout.width > 0) width.current = e.nativeEvent.layout.width
  }
  const shown = muted ? 0 : level
  const percent = Math.round(shown * 100)
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={muted ? t('media.player.unmute') : t('media.player.mute')}
        onPress={onToggleMute}
        style={styles.hit}
        testID="media-player-mute"
      >
        <Icon name={volumeIcon(level, muted)} size={22} color={colors.onPicture} />
      </Pressable>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel={`${t('media.player.volume')} ${percent}%`}
        style={styles.slider}
        onLayout={onLayout}
        testID="media-player-volume"
        {...responder.panHandlers}
      >
        <View
          pointerEvents="none"
          style={[styles.track, { backgroundColor: withAlpha(colors.onPicture, 0.3) }]}
        >
          <View
            style={[styles.fill, { width: `${percent}%`, backgroundColor: colors.onPicture }]}
          />
        </View>
        <View
          pointerEvents="none"
          style={[styles.thumb, { left: `${percent}%`, backgroundColor: colors.onPicture }]}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  hit: { minWidth: HIT, minHeight: HIT, alignItems: 'center', justifyContent: 'center' },
  slider: { width: TRACK_WIDTH, height: HIT, justifyContent: 'center', marginRight: SPACING.md },
  track: { height: TRACK_HEIGHT, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: TRACK_HEIGHT },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: RADIUS.pill,
    marginLeft: -THUMB / 2,
  },
})
