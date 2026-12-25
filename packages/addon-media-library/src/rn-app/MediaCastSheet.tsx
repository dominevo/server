/**
 * MediaCastSheet — "Play on": the TVs the home server can play on, each with what it is doing in
 * plain words (free, busy, not reachable, cannot play this file), and one button that starts the
 * chosen one. Still looking, could not look and found none are three different texts: a list that
 * has not answered is never shown as "no TV". An administrator also sees the TVs found on the
 * network and adds one from here; it is then chosen, and the film starts only on the main button.
 */
import React, { useEffect, useState } from 'react'
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  Icon,
  SheetHeader,
  SheetModal,
  type StatusKind,
  useConfirm,
  useKitIsAdmin,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { MediaFoundTvs, MediaSearchAgain } from './components/MediaFoundTvs.js'
import { MediaSkeleton } from './components/MediaSkeleton.js'
import { MediaOutlineButton } from './components/MediaOutlineButton.js'
import { MediaPrimaryButton } from './components/MediaPrimaryButton.js'
import { MediaTvRow } from './components/MediaTvRow.js'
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
import { awaitedDevices, foundRows, heldBack } from './media-found-tvs.js'
import { formatClock } from './media-progress.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useFoundTvs, useUnansweredAddCheck } from './use-found-tvs.js'
import { useCastActions, useCastSessions, useCastTargets, useMyUserId } from './use-media-cast.js'
import { useMediaT } from './use-media-t.js'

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

/** The TV chosen by a tap, or because it was added from here: the second gives way to the first. */
interface Selection {
  readonly deviceId: number
  readonly picked: boolean
}

const PILL: Readonly<Record<CastTargetStatus, StatusKind>> = {
  free: 'online',
  busy: 'degraded',
  reading: 'unknown',
  unreachable: 'offline',
  cannot: 'failed',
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
  const isAdmin = useKitIsAdmin()
  const tvs = useFoundTvs(open && isAdmin)
  const targets = useCastTargets(open, awaitedDevices(tvs.adds))
  const actions = useCastActions()
  // Whose playback a busy TV runs: asked only while the sheet is open.
  const sessions = useCastSessions(open)
  const me = useMyUserId()
  const [selected, setSelected] = useState<Selection | null>(null)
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
  const known = view.kind === 'list' ? view.targets : []
  useUnansweredAddCheck(tvs.adds, known)
  // one just added is still busy in the group below, and not in both
  const list = known.filter((target) => !heldBack(tvs.adds, target))
  const rows = foundRows(tvs.found, tvs.adds, known)
  const noTv = view.kind === 'none' || view.kind === 'absent' || (known.length > 0 && !list.length)
  // the group carries its own "Search again" where there is nothing else in the sheet
  const searchInHeader = isAdmin && !(noTv && rows.length === 0 && tvs.note !== 'searching')
  const justAdded = new Set(awaitedDevices(tvs.adds))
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
    pickable.find((target) => target.deviceId === selected?.deviceId) ??
    (selected === null ? only : undefined)

  // the add is answered seconds after the tap: a TV the person picked themselves stays
  const chooseAdded = (deviceId: number): void =>
    setSelected((prev) => (prev?.picked === true ? prev : { deviceId, picked: false }))

  const detailOf = (target: CastTarget, status: CastTargetStatus): string => {
    if (status === 'cannot') return t(castRefusalKey(refused.get(target.deviceId) ?? ''))
    if (status === 'reading') return t('media.cast.row.reading')
    if (status === 'unreachable') return t('media.cast.row.unreachable')
    if (status === 'busy')
      return t(mineOn(target) !== null ? 'media.cast.row.mine' : 'media.cast.row.busy')
    const added = justAdded.has(target.deviceId)
    return request !== null && request.positionMs !== null && request.positionMs > 0
      ? t(added ? 'media.cast.row.addedAt' : 'media.cast.row.freeAt', {
          time: formatClock(request.positionMs),
        })
      : t(added ? 'media.cast.row.added' : 'media.cast.row.free')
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
      <SheetHeader
        title={t('media.cast.playOn')}
        actions={
          searchInHeader ? (
            <MediaSearchAgain disabled={tvs.note === 'searching'} onPress={tvs.searchAgain} />
          ) : undefined
        }
        onClose={onClose}
      />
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
        {noTv && !isAdmin ? message(t('media.cast.none'), 'media-cast-none') : null}
        {list.map((target) => {
          const status = statusOf(target)
          return (
            <MediaTvRow
              key={target.deviceId}
              name={target.name}
              detail={detailOf(target, status)}
              state={{ status: PILL[status], label: t(`media.cast.status.${status}`) }}
              testID={`media-cast-target-${target.deviceId}`}
              choice={{
                selected: chosen?.deviceId === target.deviceId,
                disabled: status !== 'free' && status !== 'busy',
                accessibilityLabel: `${target.name}, ${t(`media.cast.status.${status}`)}`,
                onPress: () => setSelected({ deviceId: target.deviceId, picked: true }),
              }}
            />
          )
        })}
        {problem !== null ? (
          <Text style={[styles.message, { color: colors.danger }]} testID="media-cast-problem">
            {problem}
          </Text>
        ) : null}
        {open && startAt === null && list.length > 0 ? (
          <Text
            style={[styles.message, { color: colors.foregroundMuted }]}
            testID="media-cast-position-unknown"
          >
            {t('media.cast.positionUnknown')}
          </Text>
        ) : null}
        {isAdmin && view.kind !== 'pending' ? (
          <MediaFoundTvs
            rows={rows}
            note={tvs.note}
            notSearched={tvs.notSearched}
            switchedOff={tvs.switchedOff}
            alone={noTv}
            onAdd={(tv) => tvs.add(tv, chooseAdded)}
            onSearch={tvs.searchAgain}
          />
        ) : null}
        {list.length > 0 ? (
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
  subtitle: { flexShrink: 0, fontSize: TYPOGRAPHY.size.md, paddingTop: SPACING.xs },
  scroll: { flexGrow: 0 },
  body: { gap: SPACING.md, paddingVertical: SPACING.lg },
  message: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
  skeleton: { height: 68, borderRadius: RADIUS.lg },
  info: { flexDirection: 'row', gap: SPACING.md, alignItems: 'flex-start' },
  infoText: { flex: 1, fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
  footer: { flexDirection: 'row', gap: SPACING.md, paddingTop: SPACING.md },
  footerStacked: { gap: SPACING.md, paddingTop: SPACING.md },
})
