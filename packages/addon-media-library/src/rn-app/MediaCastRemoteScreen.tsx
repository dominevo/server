/**
 * MediaCastRemoteScreen — the remote of a title playing on a TV: where it is, back and forward
 * ten seconds, pause, the next episode, "Continue here" (stop the TV, play on this device from the
 * same second) and Stop. The home server runs the playback; this page only asks and shows.
 */
import React, { useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { EmptyState, haptics, Icon, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { MediaPoster } from './components/MediaPoster.js'
import { MediaPrimaryButton } from './components/MediaPrimaryButton.js'
import {
  castEndKey,
  castRefusalKey,
  castWhereKey,
  remoteView,
  type CastSession,
} from './media-cast.js'
import { useFootInset } from './media-bottom-inset.js'
import {
  formatClock,
  formatDuration,
  resumePositionMs,
  SEEK_STEP_MS,
  seekTarget,
} from './media-progress.js'
import { castPath } from './media-routes.js'
import { SKIP_GLYPH } from './media-skip-glyph.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TABULAR, TYPOGRAPHY } from './media-tokens.js'
import { useCastTargetName, useContinueHere } from './use-cast-sheet.js'
import { useCastActions, useCastSession } from './use-media-cast.js'
import { useMediaDevice } from './use-media-device.js'
import { useItem, useMediaUrls, useNextEpisode, useProgress } from './use-media.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

const POSTER_WIDTH = 150
const POSTER_HEIGHT = 225
const SKIP = 52
const TOGGLE = 72
const THUMB = 14
const MAX_WIDTH = 520

export interface MediaCastRemoteScreenProps {
  readonly sessionId: string
}

interface RoundButtonProps {
  readonly icon: string
  readonly label: string
  readonly size: number
  readonly primary?: boolean
  readonly disabled?: boolean
  /** Written inside the glyph: the seconds a skip arrow jumps. */
  readonly inside?: string
  readonly testID: string
  readonly onPress: () => void
}

function RoundButton({
  icon,
  label,
  size,
  primary = false,
  disabled = false,
  inside,
  testID,
  onPress,
}: RoundButtonProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID={testID}
      onPress={() => {
        haptics.tap()
        onPress()
      }}
      style={[
        styles.round,
        { width: size, height: size, backgroundColor: primary ? colors.primary : colors.surface },
        disabled ? styles.disabled : null,
      ]}
    >
      <Icon
        name={icon}
        size={primary ? 30 : inside !== undefined ? SKIP_GLYPH.row.icon : 22}
        color={primary ? colors.primaryForeground : colors.foreground}
      />
      {inside !== undefined ? (
        <Text style={[styles.inside, { color: colors.foreground }]}>{inside}</Text>
      ) : null}
    </Pressable>
  )
}

export function MediaCastRemoteScreen({
  sessionId,
}: MediaCastRemoteScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const notice = useMediaNotice()
  const bottomInset = useFootInset(SPACING['3xl'])
  const query = useCastSession(sessionId)
  const session: CastSession | null = query.data ?? null
  const item = useItem(session?.itemId ?? null)
  const next = useNextEpisode(item.data ?? null)
  // Where the next episode was left: the TV resumes it as the player on this device would.
  const nextSaved = useProgress(next.data?.id ?? null)
  const urls = useMediaUrls()
  const actions = useCastActions()
  // The title takes the remote's place: Back from the player does not return to a stopped TV.
  const continueHere = useContinueHere({ replace: true })
  const { computer } = useMediaDevice()
  // One Stop, one "next episode" at a time: a second tap would ask the TV twice.
  const asking = useRef(false)
  const [busy, setBusy] = useState(false)
  const name = useCastTargetName(session?.deviceId ?? null) ?? t('media.cast.tv')
  useMediaHeader({ form: 'inner', title: name })

  const page = (body: React.JSX.Element): React.JSX.Element => (
    <View style={[styles.page, { backgroundColor: colors.background }]}>{body}</View>
  )
  if (query.isError)
    return page(
      <MediaErrorState title={t('media.cast.loadFailed')} onRetry={() => void query.refetch()} />,
    )
  if (query.isPending) return page(<SkeletonBox style={styles.loading} />)
  if (session === null) return page(<EmptyState icon="tv" title={t('media.cast.gone')} />)

  const remote = remoteView(session)
  const detail = item.data ?? null
  const nextEpisode = next.data ?? null
  // Not known is not the start: nothing is drawn or sought from a position the TV did not report.
  const position = session.positionMs
  const duration = session.durationMs ?? detail?.durationMs ?? null
  const fraction =
    position !== null && duration !== null && duration > 0 ? Math.min(1, position / duration) : null
  const meta = [detail?.year ?? null, duration !== null ? formatDuration(duration) : null]
    .filter((part) => part !== null)
    .join(' · ')
  const failed = (): void => notice({ title: t('media.cast.controlFailed') })
  const ask = (action: 'play' | 'pause' | 'seek', positionMs?: number): void => {
    void actions
      .control(session.sessionId, action, positionMs)
      .then((ok) => {
        if (!ok) failed()
      })
      .catch(failed)
  }
  const skip = (deltaMs: number): void => {
    if (duration === null || position === null) return
    ask('seek', seekTarget(position, deltaMs, duration))
  }
  const once = (work: () => Promise<void>): void => {
    if (asking.current) return
    asking.current = true
    setBusy(true)
    void work()
      .catch(failed)
      .finally(() => {
        asking.current = false
        setBusy(false)
      })
  }
  const stop = (): void =>
    once(async () => {
      await actions.stop(session.sessionId)
      nav.back()
    })
  const playNext = (): void => {
    // Not known is not the start: a half-watched episode is not restarted, nor its position lost.
    // The player waits the same way, and like it starts at zero once the hub has no position.
    if (nextEpisode === null || nextSaved.isPending) return
    once(async () => {
      // the read failed: ask again, and start nothing while the hub cannot say
      const saved = nextSaved.data === undefined ? (await nextSaved.refetch()).data : nextSaved.data
      if (saved === undefined) {
        notice({ title: t('media.cast.nextUnknown') })
        return
      }
      const answer = await actions.start({
        itemId: nextEpisode.id,
        deviceId: session.deviceId,
        positionMs: resumePositionMs(saved, nextEpisode.durationMs),
        takeOver: true,
      })
      if (answer.ok) nav.replace(castPath(answer.session.sessionId))
      else notice({ title: t(castRefusalKey(answer.reason)) })
    })
  }

  return page(
    // scroll-inset-ok: padded by useFootInset (the kit inset floored at the safe area)
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}>
      <View style={styles.column}>
        <View style={styles.where} testID="media-cast-remote">
          <Icon name="cast" size={16} color={colors.primary} />
          <Text style={[styles.whereText, { color: colors.primary }]}>
            {remote.ended
              ? t(castEndKey(session.endedReason))
              : remote.waiting
                ? t('media.cast.waiting')
                : t(castWhereKey(session), { name })}
          </Text>
        </View>
        <MediaPoster
          uri={urls.resolve(detail?.posterPath ?? null)}
          headersFor={urls.headersFor}
          width={POSTER_WIDTH}
          height={POSTER_HEIGHT}
        />
        <View style={styles.titles}>
          {item.isPending ? (
            <SkeletonBox style={styles.titleSkeleton} />
          ) : (
            <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
              {detail?.title ?? ''}
            </Text>
          )}
          {meta.length > 0 ? (
            <Text style={[styles.meta, { color: colors.foregroundMuted }]}>{meta}</Text>
          ) : null}
        </View>
        <View style={styles.seek}>
          <View style={styles.line}>
            <View style={[styles.track, { backgroundColor: colors.border }]}>
              <View
                style={[
                  styles.fill,
                  {
                    backgroundColor: colors.primary,
                    width: `${Math.round((fraction ?? 0) * 100)}%`,
                  },
                ]}
              />
            </View>
            {fraction !== null && !remote.ended ? (
              <View
                testID="media-cast-thumb"
                style={[
                  styles.thumb,
                  { backgroundColor: colors.primary, left: `${Math.round(fraction * 100)}%` },
                ]}
              />
            ) : null}
          </View>
          <View style={styles.times}>
            <Text style={[styles.time, TABULAR, { color: colors.foregroundMuted }]}>
              {position !== null ? formatClock(position) : ''}
            </Text>
            <Text style={[styles.time, TABULAR, { color: colors.foregroundMuted }]}>
              {duration !== null ? formatClock(duration) : ''}
            </Text>
          </View>
        </View>
        {remote.toggle !== null ? (
          <View style={styles.transport}>
            <RoundButton
              icon="rotate-ccw"
              label={t('media.player.back10')}
              size={SKIP}
              inside="10"
              disabled={!remote.canSeek}
              testID="media-cast-back"
              onPress={() => skip(-SEEK_STEP_MS)}
            />
            <RoundButton
              icon={remote.toggle}
              label={t(remote.toggle === 'pause' ? 'media.player.pause' : 'media.player.play')}
              size={TOGGLE}
              primary
              testID="media-cast-toggle"
              onPress={() => ask(remote.toggle === 'pause' ? 'pause' : 'play')}
            />
            <RoundButton
              icon="rotate-cw"
              label={t('media.player.forward10')}
              size={SKIP}
              inside="10"
              disabled={!remote.canSeek}
              testID="media-cast-forward"
              onPress={() => skip(SEEK_STEP_MS)}
            />
          </View>
        ) : null}
        <View style={styles.actions}>
          {!remote.ended && nextEpisode !== null ? (
            <MediaOutlineButton
              icon="skip-forward"
              label={t('media.player.next')}
              testID="media-cast-next"
              disabled={nextSaved.isPending}
              onPress={playNext}
            />
          ) : null}
          {remote.canContinueHere ? (
            <MediaPrimaryButton
              icon={computer ? 'monitor' : 'smartphone'}
              label={t('media.cast.continueHere')}
              testID="media-cast-continue"
              disabled={busy || continueHere.pending}
              onPress={() => continueHere.run(session)}
            />
          ) : null}
          {!remote.ended ? (
            <MediaOutlineButton
              icon="square"
              tone="danger"
              label={t('media.cast.stop')}
              testID="media-cast-stop"
              onPress={stop}
            />
          ) : null}
        </View>
        {remote.canContinueHere ? (
          <Text style={[styles.hint, { color: colors.foregroundMuted }]} testID="media-cast-hint">
            {t(remote.ended ? 'media.cast.continueHintEnded' : 'media.cast.continueHint')}
          </Text>
        ) : null}
      </View>
    </ScrollView>,
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  loading: { height: POSTER_HEIGHT, margin: SCREEN_GUTTER, borderRadius: RADIUS.lg },
  content: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.xl, alignItems: 'center' },
  column: { width: '100%', maxWidth: MAX_WIDTH, alignItems: 'center', gap: SPACING.xl },
  where: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  whereText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  titles: { alignItems: 'center', gap: SPACING.sm },
  title: { fontSize: TYPOGRAPHY.size.xxl, fontWeight: TYPOGRAPHY.weight.bold, textAlign: 'center' },
  titleSkeleton: { height: 28, width: 200 },
  meta: { fontSize: TYPOGRAPHY.size.md },
  seek: { alignSelf: 'stretch', gap: SPACING.sm },
  line: { height: THUMB, justifyContent: 'center' },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    marginLeft: -THUMB / 2,
    borderRadius: RADIUS.pill,
  },
  // low in the circle, clear of the arrowhead
  inside: {
    position: 'absolute',
    fontSize: SKIP_GLYPH.row.digits,
    transform: [{ translateY: SKIP_GLYPH.row.drop }],
    fontWeight: TYPOGRAPHY.weight.bold,
  },
  track: { height: 4, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: 4 },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontSize: TYPOGRAPHY.size.sm },
  transport: { flexDirection: 'row', alignItems: 'center', gap: SPACING['2xl'] },
  round: { borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.45 },
  actions: { alignSelf: 'stretch', gap: SPACING.md },
  hint: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18, textAlign: 'center' },
})
