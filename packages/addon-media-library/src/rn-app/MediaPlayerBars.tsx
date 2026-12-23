/**
 * MediaPlayerBars — the two bars of the player overlay: the top bar (back,
 * titles, the resolution badge and its buttons) and the seek bar with the
 * elapsed and remaining clocks.
 */
import React, { useMemo, useRef, useState } from 'react'
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { formatClock } from './media-progress.js'
import { Icon, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'
import { PlayerActionButton, type PlayerAction } from './MediaPlayerControls.js'
import { useLatest } from './use-latest.js'
import { chapterIndexAt, chapterName, chapterTicks, type PlayerChapter } from './media-chapters.js'
import { scrubPositionMs } from './media-trickplay.js'
import { scrubBegin, scrubEnd, scrubMove, type ScrubState } from './media-seek-gesture.js'
import { PlayerScrubPreview, SCRUB_PREVIEW_WIDTH } from './MediaPlayerScrub.js'
import type { TrickplayData } from './use-trickplay.js'

const HIT = 44
const NO_CHAPTERS: readonly PlayerChapter[] = []
const TICK_HEIGHT = 10
const THUMB = 14

export interface PlayerTopBarProps {
  readonly paddingTop: number
  readonly paddingHorizontal: number
  readonly title: string
  readonly subtitle: string
  /** The picture's resolution in plain form (`1080p`); null when unknown, and then no badge. */
  readonly resolution: string | null
  readonly onClose: () => void
  /** The bar's buttons, left to right (play on a TV, tracks, picture in picture). */
  readonly actions: readonly PlayerAction[]
}

export function PlayerTopBar({
  paddingTop,
  paddingHorizontal,
  title,
  subtitle,
  resolution,
  onClose,
  actions,
}: PlayerTopBarProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <View style={[styles.top, { paddingTop, paddingHorizontal }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('media.player.close')}
        onPress={onClose}
        style={styles.hit}
      >
        <Icon name="chevron-left" size={22} color={colors.onPicture} />
      </Pressable>
      <View style={styles.titles}>
        <Text style={[styles.title, { color: colors.onPicture }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle.length > 0 ? (
          <Text style={[styles.subtitle, { color: colors.onPicture }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {resolution === null ? null : (
        <View style={[styles.badge, { borderColor: colors.onPicture }]} testID="media-player-badge">
          <Text style={[styles.badgeText, { color: colors.onPicture }]}>{resolution}</Text>
        </View>
      )}
      {actions.map((action) => (
        <PlayerActionButton key={action.id} action={action} />
      ))}
    </View>
  )
}

export interface PlayerSeekBarProps {
  readonly positionMs: number
  readonly durationMs: number
  readonly onSeek: (ms: number) => void
  /** The file's chapters: ticks on the bar and the chapter's name while scrubbing; none draws nothing. */
  readonly chapters?: readonly PlayerChapter[] | undefined
  /** The scrub thumbnails; absent unless the hub has them ready. */
  readonly trickplay?: TrickplayData | null | undefined
  /** The thumb is drawn at rest too (a computer: it is what the mouse takes); else only while dragging. */
  readonly thumbAtRest?: boolean
  /** A drag began (true) or ended (false): the controls stay for as long as it lasts. */
  readonly onScrubbing?: (active: boolean) => void
}

export function PlayerSeekBar({
  positionMs,
  durationMs,
  onSeek,
  chapters = NO_CHAPTERS,
  trickplay = null,
  thumbAtRest = false,
  onScrubbing,
}: PlayerSeekBarProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const trackWidth = useRef(0)
  const scrubRef = useRef<ScrubState | null>(null)
  const [scrubX, setScrubX] = useState<number | null>(null)
  const [width, setWidth] = useState(0)

  const begin = useLatest((x: number): void => {
    const next = scrubBegin(x)
    scrubRef.current = next
    setScrubX(next.x)
    onScrubbing?.(true)
  })
  const move = useLatest((dx: number): void => {
    const next = scrubMove(scrubRef.current, dx)
    scrubRef.current = next
    setScrubX(next === null ? null : next.x)
  })
  const finish = useLatest((commit: boolean): void => {
    const target = scrubEnd(scrubRef.current, commit, trackWidth.current, durationMs)
    scrubRef.current = null
    setScrubX(null)
    onScrubbing?.(false)
    if (target !== null) onSeek(target)
  })
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => begin(e.nativeEvent.locationX),
        onPanResponderMove: (_e, g) => move(g.dx),
        onPanResponderRelease: () => finish(true),
        onPanResponderTerminate: () => finish(false),
      }),
    [begin, move, finish],
  )

  const scrubMs = scrubX === null ? null : scrubPositionMs(scrubX, width, durationMs)
  const shownMs = scrubMs ?? positionMs
  const fraction = durationMs > 0 ? Math.min(1, shownMs / durationMs) : 0
  const ticks = chapterTicks(chapters, durationMs)
  const chapterLabel =
    scrubMs === null
      ? null
      : chapterName(chapters, chapterIndexAt(chapters, scrubMs), (n) =>
          t('media.player.chapterNumber', { number: n }),
        )
  const previewLeft =
    scrubX === null
      ? 0
      : Math.min(
          Math.max(0, width - SCRUB_PREVIEW_WIDTH),
          Math.max(0, scrubX - SCRUB_PREVIEW_WIDTH / 2),
        )
  return (
    <View style={styles.seekRow}>
      <Text style={[styles.clock, TABULAR, { color: colors.onPicture }]}>
        {formatClock(shownMs)}
      </Text>
      <View style={styles.trackWrap}>
        <View
          accessibilityRole="adjustable"
          accessibilityLabel={t('media.player.seek')}
          style={styles.trackHit}
          onLayout={(e) => {
            trackWidth.current = e.nativeEvent.layout.width
            setWidth(e.nativeEvent.layout.width)
          }}
          {...responder.panHandlers}
        >
          <View
            pointerEvents="none"
            style={[styles.track, { backgroundColor: withAlpha(colors.onPicture, 0.25) }]}
          >
            <View
              style={{
                height: 4,
                width: `${Math.round(fraction * 100)}%`,
                backgroundColor: colors.primary,
                borderRadius: RADIUS.sm,
              }}
            />
          </View>
          {ticks.map((tick) => (
            <View
              key={tick}
              pointerEvents="none"
              testID="media-chapter-tick"
              style={[
                styles.tick,
                {
                  left: `${tick * 100}%`,
                  backgroundColor: withAlpha(colors.onPicture, 0.9),
                },
              ]}
            />
          ))}
          {scrubX === null && !thumbAtRest ? null : (
            <View
              pointerEvents="none"
              testID="media-seek-thumb"
              style={[
                styles.thumb,
                { left: `${fraction * 100}%`, backgroundColor: colors.primary },
              ]}
            />
          )}
        </View>
        {scrubMs === null ? null : (
          <View pointerEvents="none" style={[styles.preview, { left: previewLeft }]}>
            <PlayerScrubPreview positionMs={scrubMs} chapter={chapterLabel} trickplay={trickplay} />
          </View>
        )}
      </View>
      <Text
        style={[styles.clockRight, TABULAR, { color: colors.onPicture }]}
      >{`-${formatClock(Math.max(0, durationMs - shownMs))}`}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  hit: {
    width: HIT,
    height: HIT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  titles: { flex: 1 },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
  subtitle: { fontSize: TYPOGRAPHY.size.sm, opacity: 0.8 },
  badge: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    opacity: 0.85,
  },
  badgeText: {
    fontSize: TYPOGRAPHY.size.xs,
    fontWeight: TYPOGRAPHY.weight.bold,
  },
  seekRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  clock: { width: 52, fontSize: TYPOGRAPHY.size.sm },
  clockRight: { width: 60, fontSize: TYPOGRAPHY.size.sm, textAlign: 'right' },
  trackWrap: { flex: 1, height: HIT },
  trackHit: { flex: 1, height: HIT, justifyContent: 'center' },
  tick: {
    position: 'absolute',
    top: (HIT - TICK_HEIGHT) / 2,
    width: 2,
    height: TICK_HEIGHT,
    marginLeft: -1,
    borderRadius: RADIUS.sm,
  },
  thumb: {
    position: 'absolute',
    top: (HIT - THUMB) / 2,
    width: THUMB,
    height: THUMB,
    marginLeft: -THUMB / 2,
    borderRadius: RADIUS.pill,
  },
  preview: { position: 'absolute', bottom: HIT },
  track: { height: 4, borderRadius: RADIUS.sm, overflow: 'hidden' },
})
