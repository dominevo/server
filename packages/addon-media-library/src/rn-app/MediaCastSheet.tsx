/**
 * MediaCastSheet — "Play on": the TVs the home server can play on, each with what it is doing in
 * plain words (free, busy, not reachable, cannot play this file), and one button that starts the
 * chosen one. Still looking, could not look and found none are three different texts: a list that
 * has not answered is never shown as "no TV".
 */
import React, { useEffect, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  Icon,
  SheetHeader,
  SheetModal,
  StatusPill,
  useConfirm,
  useKitIsAdmin,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { MediaSkeleton } from './components/MediaSkeleton.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { MediaPrimaryButton } from './components/MediaPrimaryButton.js'
import {
  CAST_UNANSWERED,
  castRefusalKey,
  castTargetsView,
  isFileRefusal,
  ownSessionOn,
  targetStatus,
  type CastSession,
  type CastStart,
  type CastTarget,
  type CastTargetStatus,
} from './media-cast.js'
import { formatClock } from './media-progress.js'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
import { useCastActions, useCastSessions, useCastTargets, useMyUserId } from './use-media-cast.js'
import { useMediaT } from './use-media-t.js'

const TILE = 44
const DIM_OPACITY = 0.55
const SELECTED_TINT = 0.12
const SKELETON_ROWS = [0, 1] as const
/** Narrower than this, the footer's two buttons are stacked so the TV's name is not cut. */
const STACK_FOOTER_BELOW = 480

/** What is asked to play, and from where. `positionMs: null` = where to start is not known yet. */
export interface CastRequest {
  readonly itemId: string
  readonly title: string
  readonly positionMs: number | null
}

export interface MediaCastSheetProps {
  /** `null` closes the sheet. */
  readonly request: CastRequest | null
  readonly onClose: () => void
  /** The TV took it: the caller opens the remote. */
  readonly onStarted: (session: CastSession) => void
  /** A TV in the list already plays this title for this person: the caller opens its remote. */
  readonly onOpenRemote: (sessionId: string) => void
}

type PillStatus = 'online' | 'degraded' | 'offline' | 'failed'
const PILL: Readonly<Record<CastTargetStatus, PillStatus>> = {
  free: 'online',
  busy: 'degraded',
  unreachable: 'offline',
  cannot: 'failed',
}

interface TargetRowProps {
  readonly target: CastTarget
  readonly status: CastTargetStatus
  readonly detail: string
  readonly selected: boolean
  readonly onPress: () => void
}

function TargetRow({
  target,
  status,
  detail,
  selected,
  onPress,
}: TargetRowProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const pickable = status === 'free' || status === 'busy'
  const dim = pickable ? null : styles.dim
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: !pickable }}
      accessibilityLabel={`${target.name}, ${t(`media.cast.status.${status}`)}`}
      disabled={!pickable}
      testID={`media-cast-target-${target.deviceId}`}
      onPress={onPress}
      style={[
        styles.row,
        {
          borderColor: selected ? colors.primary : colors.border,
          backgroundColor: selected ? withAlpha(colors.primary, SELECTED_TINT) : colors.surface,
        },
      ]}
    >
      <View style={[styles.tile, { backgroundColor: colors.background }, dim]}>
        <Icon name="tv" size={22} color={selected ? colors.primary : colors.foregroundMuted} />
      </View>
      <View style={styles.rowText}>
        {/* The state sits beside the name and drops under it when the row is narrow, so it never
            squeezes the sentence; it keeps its full colour on a TV that cannot be picked. */}
        <View style={styles.nameLine}>
          <Text style={[styles.name, { color: colors.foreground }, dim]} numberOfLines={1}>
            {target.name}
          </Text>
          <StatusPill status={PILL[status]} label={t(`media.cast.status.${status}`)} size="sm" />
        </View>
        <Text style={[styles.detail, { color: colors.foregroundMuted }]}>{detail}</Text>
      </View>
    </Pressable>
  )
}

export function MediaCastSheet({
  request,
  onClose,
  onStarted,
  onOpenRemote,
}: MediaCastSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const confirm = useConfirm()
  const stacked = useWindowDimensions().width < STACK_FOOTER_BELOW
  const open = request !== null
  const targets = useCastTargets(open)
  const actions = useCastActions()
  // Whose playback a busy TV runs: asked only while the sheet is open.
  const sessions = useCastSessions(open)
  const me = useMyUserId()
  const [selected, setSelected] = useState<number | null>(null)
  const [refused, setRefused] = useState<ReadonlyMap<number, string>>(new Map())
  const [problem, setProblem] = useState<string | null>(null)
  const itemId = request?.itemId ?? null
  // what one file was refused says nothing about the next one
  useEffect(() => {
    setSelected(null)
    setRefused(new Map())
    setProblem(null)
  }, [itemId])
  // a sheet opened again does not repeat what went wrong the last time
  useEffect(() => {
    if (open) setProblem(null)
  }, [open])

  const view = castTargetsView(targets)
  const isAdmin = useKitIsAdmin()
  const list = view.kind === 'list' ? view.targets : []
  const statusOf = (target: CastTarget): CastTargetStatus => targetStatus(target, refused)
  // Only this person's own playback is "mine"; an administrator sees everyone's in the list.
  const mineOn = (target: CastTarget): CastSession | null => ownSessionOn(target, sessions.data, me)
  // The remote of a TV is offered only where it already plays THIS title for this person.
  const remoteOn = (target: CastTarget): string | null => {
    const mine = mineOn(target)
    return mine !== null && request !== null && mine.itemId === request.itemId
      ? mine.sessionId
      : null
  }
  const startAt = request?.positionMs ?? null
  const pickable = list.filter((target) => {
    const status = statusOf(target)
    return status === 'free' || status === 'busy'
  })
  // one TV that can take it is chosen without a tap
  const only = pickable.length === 1 ? pickable[0] : undefined
  const chosen =
    pickable.find((target) => target.deviceId === selected) ??
    (selected === null ? only : undefined)

  const detailOf = (target: CastTarget, status: CastTargetStatus): string => {
    if (status === 'cannot') return t(castRefusalKey(refused.get(target.deviceId) ?? ''))
    if (status === 'unreachable') return t('media.cast.row.unreachable')
    if (status === 'busy')
      return t(mineOn(target) !== null ? 'media.cast.row.mine' : 'media.cast.row.busy')
    return request !== null && request.positionMs !== null && request.positionMs > 0
      ? t('media.cast.row.freeAt', { time: formatClock(request.positionMs) })
      : t('media.cast.row.free')
  }

  const startOn = async (target: CastTarget, takeOver: boolean): Promise<void> => {
    if (request === null || startAt === null) return
    setProblem(null)
    const answer = await actions
      .start({
        itemId: request.itemId,
        deviceId: target.deviceId,
        positionMs: startAt,
        ...(takeOver ? { takeOver: true } : {}),
      })
      .catch((): CastStart => CAST_UNANSWERED)
    if (answer.ok) {
      onStarted(answer.session)
      return
    }
    if (isFileRefusal(answer.reason)) {
      setRefused((prev) => new Map(prev).set(target.deviceId, answer.reason))
      setSelected(null)
      return
    }
    if (answer.reason === 'busy' && !takeOver) {
      await replaceOn(target)
      return
    }
    setProblem(t(castRefusalKey(answer.reason)))
  }
  const replaceOn = async (target: CastTarget): Promise<void> => {
    const yes = await confirm({
      title: t('media.cast.replaceTitle', { name: target.name }),
      message: t('media.cast.replaceBody'),
      confirmLabel: t('media.cast.replaceConfirm'),
    })
    if (yes) await startOn(target, true)
  }
  const onPlay = (): void => {
    if (chosen === undefined || actions.starting) return
    const remote = remoteOn(chosen)
    if (remote !== null) {
      onOpenRemote(remote)
      return
    }
    void (statusOf(chosen) === 'busy' ? replaceOn(chosen) : startOn(chosen, false))
  }

  const message = (text: string, testID: string): React.JSX.Element => (
    <Text style={[styles.message, { color: colors.foregroundMuted }]} testID={testID}>
      {text}
    </Text>
  )

  const cancelButton = (
    <MediaOutlineButton
      icon="x"
      label={t('media.common.cancel')}
      testID="media-cast-cancel"
      onPress={onClose}
    />
  )

  return (
    <SheetModal
      visible={open}
      onClose={onClose}
      testID="media-cast-sheet"
      dialogLabel={t('media.cast.playOn')}
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.lg },
      ]}
    >
      <SheetHeader title={t('media.cast.playOn')} onClose={onClose} />
      <Text style={[styles.subtitle, { color: colors.foregroundMuted }]} numberOfLines={1}>
        {request?.title ?? ''}
      </Text>
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        {view.kind === 'pending' ? (
          <View style={styles.body} testID="media-cast-searching">
            <Text style={[styles.message, { color: colors.foregroundMuted }]}>
              {t('media.cast.searching')}
            </Text>
            {SKELETON_ROWS.map((n) => (
              <MediaSkeleton key={n} style={styles.skeleton} />
            ))}
          </View>
        ) : null}
        {view.kind === 'unknown' ? (
          <View style={styles.body}>
            {message(t('media.cast.unknown'), 'media-cast-unknown')}
            <MediaOutlineButton
              icon="rotate-cw"
              label={t('media.common.retry')}
              testID="media-cast-retry"
              onPress={() => void targets.refetch()}
            />
          </View>
        ) : null}
        {view.kind === 'none' || view.kind === 'absent'
          ? message(t(isAdmin ? 'media.cast.noneAdmin' : 'media.cast.none'), 'media-cast-none')
          : null}
        {list.map((target) => {
          const status = statusOf(target)
          return (
            <TargetRow
              key={target.deviceId}
              target={target}
              status={status}
              detail={detailOf(target, status)}
              selected={chosen?.deviceId === target.deviceId}
              onPress={() => setSelected(target.deviceId)}
            />
          )
        })}
        {problem !== null ? (
          <Text style={[styles.message, { color: colors.danger }]} testID="media-cast-problem">
            {problem}
          </Text>
        ) : null}
        {open && startAt === null && view.kind === 'list' ? (
          <Text
            style={[styles.message, { color: colors.foregroundMuted }]}
            testID="media-cast-position-unknown"
          >
            {t('media.cast.positionUnknown')}
          </Text>
        ) : null}
        {view.kind === 'list' ? (
          <View style={styles.info}>
            <Icon name="info" size={16} color={colors.foregroundMuted} />
            <Text style={[styles.infoText, { color: colors.foregroundMuted }]}>
              {t('media.cast.info')}
            </Text>
          </View>
        ) : null}
      </ScrollView>
      <View style={stacked ? styles.footerStacked : styles.footer}>
        {stacked ? null : cancelButton}
        <MediaPrimaryButton
          icon="cast"
          grow={!stacked}
          disabled={
            chosen === undefined ||
            actions.starting ||
            (startAt === null && remoteOn(chosen) === null)
          }
          testID="media-cast-start"
          label={
            chosen === undefined
              ? t('media.cast.pick')
              : remoteOn(chosen) !== null
                ? t('media.cast.openRemote')
                : t('media.cast.playOnTv', { name: chosen.name })
          }
          onPress={onPlay}
        />
        {stacked ? cancelButton : null}
      </View>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
    paddingHorizontal: SPACING.xl,
    maxHeight: '88%',
  },
  subtitle: { fontSize: TYPOGRAPHY.size.md, paddingTop: SPACING.xs },
  scroll: { flexGrow: 0 },
  body: { gap: SPACING.md, paddingVertical: SPACING.lg },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    padding: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  dim: { opacity: DIM_OPACITY },
  tile: {
    width: TILE,
    height: TILE,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, gap: SPACING.xs },
  nameLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: SPACING.md,
    rowGap: SPACING.xs,
  },
  name: { flexShrink: 1, fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  detail: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
  message: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
  skeleton: { height: 68, borderRadius: RADIUS.lg },
  info: { flexDirection: 'row', gap: SPACING.md, alignItems: 'flex-start' },
  infoText: { flex: 1, fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
  footer: { flexDirection: 'row', gap: SPACING.md, paddingTop: SPACING.md },
  footerStacked: { gap: SPACING.md, paddingTop: SPACING.md },
})
