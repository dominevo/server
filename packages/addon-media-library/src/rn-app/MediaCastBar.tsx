/**
 * MediaCastBar — "Playing on <TV>" at the foot of every Media screen while one of this person's
 * titles runs on a TV: the picture, the title and where it is, a pause button and a thin line of
 * progress. A tap opens the remote. Nothing is drawn while no playback is known.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { useIsFocused } from '@react-navigation/native'
import { haptics, Icon, useKitTheme } from '@dominevo/viewer-kit'
import { castWhereKey, remoteView } from './media-cast.js'
import {
  CAST_BAR_TITLE_LINE_HEIGHT,
  CAST_BAR_WHERE_LINE_HEIGHT,
  CAST_BAR_WHERE_LINES,
  useFootInset,
} from './media-bottom-inset.js'
import { formatClock } from './media-progress.js'
import { castPath } from './media-routes.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TABULAR, TYPOGRAPHY } from './media-tokens.js'
import { useAuthedSource } from './use-authed-source.js'
import { useCastTargetName } from './use-cast-sheet.js'
import { useActiveCast, useCastActions } from './use-media-cast.js'
import { useItem, useMediaUrls } from './use-media.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

const THUMB_WIDTH = 64
const THUMB_HEIGHT = 40
const BUTTON = 40
const MAX_WIDTH = 720
const WHERE_ICON = 14

export interface MediaCastBarProps {
  /** The page already says where this title is playing (its own banner): no bar for it. */
  readonly exceptItemId?: string
}

export function MediaCastBar({ exceptItemId }: MediaCastBarProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const notice = useMediaNotice()
  const bottom = useFootInset(SPACING.lg)
  // A page under another one does not keep asking the hub what plays.
  const session = useActiveCast(useIsFocused())
  const item = useItem(session?.itemId ?? null)
  const urls = useMediaUrls()
  const actions = useCastActions()
  const name = useCastTargetName(session?.deviceId ?? null) ?? t('media.cast.tv')
  const detail = item.data ?? null
  const picture = useAuthedSource(
    urls.resolve(detail?.fanartPath ?? detail?.posterPath ?? null),
    urls.headersFor,
  )
  if (session === null || session.itemId === exceptItemId) return null

  const remote = remoteView(session)
  const where = t(castWhereKey(session), { name })
  const fraction =
    session.positionMs !== null && session.durationMs !== null && session.durationMs > 0
      ? Math.min(1, session.positionMs / session.durationMs)
      : 0
  const line = [
    detail?.title ?? null,
    session.positionMs !== null ? formatClock(session.positionMs) : null,
  ]
    .filter((part) => part !== null)
    .join(' · ')
  const toggle = (): void => {
    if (remote.toggle === null) return
    haptics.tap()
    void actions
      .control(session.sessionId, remote.toggle)
      .then((ok) => {
        if (!ok) notice({ title: t('media.cast.controlFailed') })
      })
      .catch(() => notice({ title: t('media.cast.controlFailed') }))
  }

  return (
    <View
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, styles.anchor, { paddingBottom: bottom }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${where}. ${t('media.cast.openRemote')}`}
        testID="media-cast-bar"
        onPress={() => nav.open(castPath(session.sessionId))}
        style={[
          styles.bar,
          {
            backgroundColor: colors.backgroundElevated,
            borderColor: colors.primary,
          },
        ]}
      >
        <View style={styles.content}>
          <View style={[styles.thumb, { backgroundColor: colors.surface }]}>
            {picture !== null ? (
              <Image
                source={picture}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            ) : null}
          </View>
          <View style={styles.text}>
            <View style={styles.where}>
              <View style={styles.whereIcon}>
                <Icon name="cast" size={WHERE_ICON} color={colors.primary} />
              </View>
              <Text
                style={[styles.whereText, { color: colors.primary }]}
                numberOfLines={CAST_BAR_WHERE_LINES}
                testID="media-cast-bar-where"
              >
                {where}
              </Text>
            </View>
            <Text style={[styles.line, TABULAR, { color: colors.foreground }]} numberOfLines={1}>
              {line}
            </Text>
          </View>
          {remote.toggle !== null ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(
                remote.toggle === 'pause' ? 'media.player.pause' : 'media.player.play',
              )}
              testID="media-cast-bar-toggle"
              hitSlop={8}
              onPress={toggle}
              style={[
                styles.button,
                // one step off the bar's own colour, so the circle is seen on it in both themes
                { backgroundColor: colors.surfaceHover, borderColor: colors.border },
              ]}
            >
              <Icon name={remote.toggle} size={18} color={colors.foreground} />
            </Pressable>
          ) : null}
        </View>
        <View style={[styles.track, { backgroundColor: colors.border }]}>
          <View
            style={[
              styles.fill,
              { backgroundColor: colors.primary, width: `${Math.round(fraction * 100)}%` },
            ]}
          />
        </View>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  anchor: { justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: SCREEN_GUTTER },
  bar: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  content: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg, padding: SPACING.md },
  thumb: { width: THUMB_WIDTH, height: THUMB_HEIGHT, borderRadius: RADIUS.sm, overflow: 'hidden' },
  text: { flex: 1, gap: SPACING.xs },
  // the icon sits on the first line when the name takes a second one
  where: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.sm },
  whereIcon: { height: CAST_BAR_WHERE_LINE_HEIGHT, justifyContent: 'center' },
  whereText: {
    flex: 1,
    fontSize: TYPOGRAPHY.size.sm,
    lineHeight: CAST_BAR_WHERE_LINE_HEIGHT,
    fontWeight: TYPOGRAPHY.weight.bold,
  },
  line: { fontSize: TYPOGRAPHY.size.md, lineHeight: CAST_BAR_TITLE_LINE_HEIGHT },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  track: { height: 3 },
  fill: { height: 3 },
})
