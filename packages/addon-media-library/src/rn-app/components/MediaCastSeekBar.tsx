/**
 * MediaCastSeekBar — where a title is on the TV: the line, its thumb and the two clocks. The thumb can
 * be dragged while the TV takes a seek; it seeks once, at release, and shows the place asked for until
 * the TV reports that it went there, for a few seconds at most.
 */
import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { formatClock } from '../media-progress.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from '../media-tokens.js'
import { scrubPositionMs } from '../media-trickplay.js'
import { useBarScrub } from '../use-bar-scrub.js'
import { useMediaT } from '../use-media-t.js'

const THUMB = 14
/** The line is thin: a finger may land this far above or below it. */
const REACH = 15
/** A TV that never confirms the seek: the bar goes back to what it last reported. */
const ASKED_MS = 5_000

/** The seek under way: where to, and where the TV was when it was asked. */
interface Asked {
  readonly ms: number
  readonly fromMs: number | null
}

/**
 * Whether the TV took the seek: a report nearer the asked place than the old one. A report from before
 * it obeyed is still near the old one, and a TV lands on a frame it can start from, seconds off.
 */
function obeyed({ ms, fromMs }: Asked, reportedMs: number | null): boolean {
  if (reportedMs === null || fromMs === null) return false
  return Math.abs(reportedMs - ms) < Math.abs(reportedMs - fromMs)
}

export interface MediaCastSeekBarProps {
  /** `null`: the TV has not reported it. */
  readonly positionMs: number | null
  readonly durationMs: number | null
  /** The TV takes a seek now. */
  readonly canSeek: boolean
  readonly ended: boolean
  readonly onSeek: (ms: number) => void
  /** The page must not scroll while this is true. */
  readonly onScrubbing: (active: boolean) => void
}

export function MediaCastSeekBar({
  positionMs,
  durationMs,
  canSeek,
  ended,
  onSeek,
  onScrubbing,
}: MediaCastSeekBarProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const [asked, setAsked] = useState<Asked | null>(null)
  const known = positionMs !== null && durationMs !== null && durationMs > 0
  const draggable = canSeek && known && !ended
  const scrub = useBarScrub({
    durationMs: durationMs ?? 0,
    enabled: draggable,
    onScrubbing,
    onSeek: (ms) => {
      setAsked({ ms, fromMs: positionMs })
      onSeek(ms)
    },
  })
  useEffect(() => {
    setAsked((now) => (now !== null && obeyed(now, positionMs) ? null : now))
  }, [positionMs])
  useEffect(() => {
    if (asked === null) return
    const timer = setTimeout(() => setAsked(null), ASKED_MS)
    return () => clearTimeout(timer)
  }, [asked])

  const shownMs =
    scrub.x !== null && durationMs !== null
      ? scrubPositionMs(scrub.x, scrub.width, durationMs)
      : (asked?.ms ?? positionMs)
  const fraction =
    shownMs !== null && durationMs !== null && durationMs > 0
      ? Math.min(1, shownMs / durationMs)
      : null
  const percent = `${Math.round((fraction ?? 0) * 100)}%` as const
  return (
    <View style={styles.seek}>
      <View style={styles.line}>
        <View style={[styles.track, { backgroundColor: colors.border }]}>
          <View style={[styles.fill, { backgroundColor: colors.primary, width: percent }]} />
        </View>
        {fraction !== null && !ended ? (
          <View
            testID="media-cast-thumb"
            style={[styles.thumb, { backgroundColor: colors.primary, left: percent }]}
          />
        ) : null}
        {draggable ? (
          <View
            accessibilityRole="adjustable"
            accessibilityLabel={t('media.player.seek')}
            testID="media-cast-seek"
            style={styles.reach}
            onLayout={scrub.onLayout}
            {...scrub.handlers}
          />
        ) : null}
      </View>
      <View style={styles.times}>
        <Text
          testID="media-cast-position"
          style={[styles.time, TABULAR, { color: colors.foregroundMuted }]}
        >
          {shownMs !== null ? formatClock(shownMs) : ''}
        </Text>
        <Text style={[styles.time, TABULAR, { color: colors.foregroundMuted }]}>
          {durationMs !== null ? formatClock(durationMs) : ''}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  seek: { alignSelf: 'stretch', gap: SPACING.sm },
  line: { height: THUMB, justifyContent: 'center' },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    marginLeft: -THUMB / 2,
    borderRadius: RADIUS.pill,
  },
  reach: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: -REACH,
    bottom: -REACH,
  },
  track: { height: 4, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: 4 },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontSize: TYPOGRAPHY.size.sm },
})
