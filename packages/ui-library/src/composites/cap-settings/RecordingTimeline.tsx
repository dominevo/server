import { RECORDING_SOURCE_DOMINEVO_ADDON } from '@dominevo/types'
import { Film, Pause, Play, Radio } from 'lucide-react'
import {
  type JSX,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from 'react'
import { useRecordedPlayback } from '../../contexts/recorded-playback'
import { type UiTextFn, useUiText } from '../../contexts/ui-text'
import {
  usePipelineAnalyticsGetAudioEvents,
  usePipelineAnalyticsGetEventDensity,
  usePipelineAnalyticsGetMotionEvents,
  usePipelineAnalyticsGetObjectEvents,
  useRecordingGetAvailability,
  useRecordingGetDaysWithRecordings,
} from '../../generated/system-hooks'
import { useRecordedCommand } from '../../hooks/use-recorded-command'
import { formatLocaleDateTime, formatLocaleTime } from '../../lib/format-locale'
import type { RecordedPlaybackMode } from '../../lib/recorded-control-protocol'
import {
  type PlaybackControlSink,
  selectActiveEpoch,
  usePlaybackMachine,
} from '../../playback/playback-machine'
import { Button } from '../../primitives/button'
import { EmptyState } from '../empty-state'
import { ErrorBox } from '../error-box'
import { SendFrameToTrainingButton } from '../training/send-frame-to-training'
import { CoverageTrack } from './CoverageTrack'
import { type BucketClip, EventBucketStrip } from './EventBucketStrip'
import { EventHeatmap } from './EventHeatmap'
import type { ClipKind } from './event-thumb'
import { type AvailabilityRange, mergeAvailabilitySpans } from './recording-spans'
import {
  axisTicks,
  bucketMsForSpan,
  type DayWindow,
  type DensityPoint,
  dayWindow,
  densityPointsToRows,
  densityRowsToBuckets,
  formatFootageDuration,
  latestPastDay,
  panWindow,
  pickLatestFootage,
  seekTargetForSpans,
} from './recording-timeline-model'
import { TimelineControls } from './TimelineControls'

// All recognized event kinds in canonical order.
const ALL_KINDS: readonly ClipKind[] = ['motion', 'object', 'audio']

// Initial and incremental page size for the drill-down event queries.
const INITIAL_PAGE = 60
// How many ms one pixel of horizontal delta maps to when panning via wheel.
// Calibrated so a standard wheel tick (~100 px of deltaX) pans ~30 min.
const PAN_MS_PER_PX = 18_000 / 100
// Per-event playback padding around a point event.
const EVENT_PRE_MS = 5_000
const EMPTY_RANGES: readonly AvailabilityRange[] = []
// How far back the "latest footage" lookup reads the recorder's calendar.
const LATEST_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

// Human labels for the frame-push playback mode chip.
function modeLabel(t: UiTextFn, mode: RecordedPlaybackMode): string {
  switch (mode) {
    case 'live':
      return t('uiLibrary.recordingTimeline.modeLive', 'Live')
    case 'loading':
      return t('uiLibrary.recordingTimeline.modeLoading', 'Loading…')
    case 'playing':
      return t('uiLibrary.recordingTimeline.modePlaying', 'Playing')
    case 'paused':
      return t('uiLibrary.recordingTimeline.modePaused', 'Paused')
    case 'gap':
      return t('uiLibrary.recordingTimeline.modeGap', 'No footage')
    case 'ended':
      return t('uiLibrary.recordingTimeline.modeEnded', 'Ended')
    case 'error':
      return t('uiLibrary.recordingTimeline.modeError', 'Error')
  }
}

interface RecordingTimelineProps {
  readonly deviceId: number
  /**
   * Ask the timeline to play from a moment (an event a neighbouring list was
   * clicked on). A new `nonce` is a new request — the same instant twice is
   * two requests. The timeline moves to that day, then plays like a click on
   * an event clip.
   */
  readonly seekTo?: { readonly atMs: number; readonly nonce: number }
  /** Shift + drag on the coverage bar selects a range and reports it here. */
  readonly onExportRange?: (fromMs: number, toMs: number) => void
  /** Told the visible window whenever it moves (day, zoom, pan, seek). */
  readonly onViewChange?: (view: DayWindow) => void
  /**
   * Draw the density bar from these events instead of the server histogram —
   * a surface that filters its event list passes that filtered list, so the
   * list and the bar never disagree. Absent: the server's unfiltered density.
   */
  readonly densityPoints?: readonly DensityPoint[]
  /** Extra lanes drawn under the coverage bar, over the same window. */
  readonly lanes?: ReactNode
  /**
   * The surface's own filters, drawn at the start of the controls row so the
   * page has ONE bar: its filters, then the date and window controls.
   */
  readonly toolbar?: ReactNode
}

// Continuous navigable timeline: date picker, a click-to-seek coverage track,
// and a motion/object/audio event-density heatmap. Selecting a heatmap bucket
// reveals that window's events as a thumbnail strip.
//
// Playback (R9) is WebRTC only: coverage clicks/drags and event clicks drive
// the broker's `TimelineSession`/`RecordedFeeder` over the hero player's
// `dominevo-control` datachannel (RecordedPlaybackProvider + StreamPanel on the
// same page) — recorded frames arrive on the SAME live WebRTC `<video>`, with
// drag-scrub (throttled), commit-on-release, a ~1 Hz playhead, pause/resume,
// and a Go-Live return. While the player is stopped a click starts its
// session, holds the seek and sends it when the channel opens; a session that
// cannot open is reported with its reason (`useRecordedCommand`).
export function RecordingTimeline({
  deviceId,
  seekTo,
  onExportRange,
  onViewChange,
  densityPoints,
  lanes,
  toolbar,
}: RecordingTimelineProps): JSX.Element {
  const t = useUiText()
  const recordedCommand = useRecordedCommand(deviceId)
  const { submit: submitCommand } = recordedCommand
  const [selectedBucket, setSelectedBucket] = useState<number | null>(null)
  const [playheadMs, setPlayheadMs] = useState<number | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  // ── R9: frame-push recorded playback over the dominevo-control channel ────
  const recorded = useRecordedPlayback()
  const {
    send: sendControl,
    mode: recordedMode,
    positionMs: recordedPositionMs,
    presentedMs,
  } = recorded
  const framePush = recorded.channelOpen
  const framePushRef = useRef(framePush)
  framePushRef.current = framePush

  // Sink over the datachannel. `scrubStart`/`scrubTo` are client-side only —
  // the wire protocol has no per-move scrub message (the server only ever
  // sees the committed target); they remain the hook-point for a future
  // WebCodecs drag preview (R8).
  const sink = useMemo<PlaybackControlSink>(
    () => ({
      scrubStart: () => {},
      scrubTo: () => {},
      scrubCommit: (epochMs: number) => {
        sendControl({ t: 'scrubCommit', epoch: epochMs })
      },
      seek: (epochMs: number) => {
        sendControl({ t: 'seek', epoch: epochMs })
      },
      goLive: () => {
        sendControl({ t: 'goLive' })
      },
    }),
    [sendControl],
  )
  const recordedModeRef = useRef(recordedMode)
  recordedModeRef.current = recordedMode
  const isPlayerLive = useCallback((): boolean => recordedModeRef.current === 'live', [])
  const machine = usePlaybackMachine(sink, isPlayerLive)
  const {
    state: playback,
    beginScrub,
    moveScrub,
    commitScrub,
    seek: scrubSeek,
    adoptSeek,
    reportPosition,
    reportEmbedState,
    swapCamera: resetPlayback,
    goLive: machineGoLive,
  } = machine
  const scrubbing = playback.mode === 'seeking'

  // The server's position reports reconcile against the last seek: a report
  // still in flight from BEFORE it is dropped, and the drag target wins mid-drag.
  useEffect(() => {
    if (recordedPositionMs !== null) reportPosition(recordedPositionMs)
  }, [recordedPositionMs, reportPosition])

  // gap / error from the feeder surface on the timeline (only while recorded).
  useEffect(() => {
    reportEmbedState(recordedMode)
  }, [recordedMode, reportEmbedState])

  // Recorded playback that did not start from this timeline (the hero player's
  // own play, a clip) is adopted at the server's first report, so the playhead
  // follows it without a seek being re-sent.
  useEffect(() => {
    if (
      recorded.channelOpen &&
      recordedMode !== 'live' &&
      recordedPositionMs !== null &&
      playback.mode === 'live'
    ) {
      adoptSeek(recordedPositionMs, 'timeline')
    }
  }, [recorded.channelOpen, recordedMode, recordedPositionMs, playback.mode, adoptSeek])

  // Back to live (goLive ack / channel drop) → clear the scrub position. The
  // reset sends nothing: the server is already live or gone.
  useEffect(() => {
    if (!recorded.channelOpen || recordedMode === 'live') resetPlayback(null)
  }, [recorded.channelOpen, recordedMode, resetPlayback])

  const handleGoLive = useCallback((): void => {
    machineGoLive()
  }, [machineGoLive])

  const handleRateToggle = useCallback((): void => {
    sendControl({
      t: 'setRate',
      rate: recordedModeRef.current === 'paused' ? 1 : 0,
    })
  }, [sendControl])

  // D5: type filter — which event kinds to display and query.
  const [enabledKinds, setEnabledKinds] = useState<ReadonlySet<ClipKind>>(() => new Set(ALL_KINDS))
  const toggleKind = useCallback((kind: ClipKind): void => {
    setEnabledKinds((current) => {
      const next = new Set(current)
      if (next.has(kind)) {
        next.delete(kind)
      } else {
        next.add(kind)
      }
      return next
    })
  }, [])

  // D5: pagination — page limit resets when the selected bucket changes.
  const [pageLimit, setPageLimit] = useState(INITIAL_PAGE)
  const handleLoadMore = useCallback((): void => {
    setPageLimit((n) => n + INITIAL_PAGE)
  }, [])

  // D5: reset pagination whenever the selected bucket changes.
  useEffect(() => {
    setPageLimit(INITIAL_PAGE)
  }, [selectedBucket])

  // D2: view state — navigable day window
  const [day, setDay] = useState<Date>(() => new Date())
  const [view, setView] = useState<DayWindow>(() => dayWindow(new Date(), Date.now()))

  // The full calendar-day bounds (used for clamp targets in D3 zoom/pan).
  const computedDayBounds = useMemo(() => dayWindow(day, Date.now()), [day])

  const handleDayChange = useCallback((d: Date): void => {
    setDay(d)
    setView(dayWindow(d, Date.now()))
    setSelectedBucket(null)
  }, [])

  const navigatedRef = useRef(false)
  const handleUserDayChange = useCallback(
    (d: Date): void => {
      navigatedRef.current = true
      handleDayChange(d)
    },
    [handleDayChange],
  )

  const handleViewChange = useCallback((w: DayWindow): void => {
    setView(w)
    setSelectedBucket(null)
  }, [])

  // D3: wheel-pan — horizontal scroll or shift+vertical scroll pans the view.
  const trackAreaRef = useRef<HTMLDivElement>(null)

  const handleWheel = useCallback(
    (e: WheelEvent<HTMLDivElement>): void => {
      const deltaX = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0
      if (deltaX === 0) return
      e.preventDefault()
      const deltaMs = deltaX * PAN_MS_PER_PX
      setView((current) => panWindow(current, computedDayBounds, deltaMs))
    },
    [computedDayBounds],
  )

  // D3: adaptive bucketing — bucket size scales with the visible span.
  const bucketMs = bucketMsForSpan(view.toMs - view.fromMs)

  // OURS, by name (D625). The admin Recordings page is the recorder's own
  // surface; the per-camera source picker lives in the viewer.
  const availabilityQuery = useRecordingGetAvailability({
    deviceId,
    provider: RECORDING_SOURCE_DOMINEVO_ADDON,
    fromMs: view.fromMs,
    toMs: view.toMs,
  })

  const eventDensityQuery = usePipelineAnalyticsGetEventDensity(
    {
      deviceId,
      since: view.fromMs,
      until: view.toMs,
      bucketMs,
    },
    { enabled: densityPoints === undefined },
  )

  useEffect(() => {
    onViewChange?.(view)
  }, [view, onViewChange])

  // An `unreadable` answer is NOT an empty bar. Drawing it as one is the
  // failure D393 names: "no footage" where the truth is "nobody looked".
  const availabilityUnreadable = availabilityQuery.data?.read === 'unreadable'
  const ranges =
    availabilityQuery.data?.read === 'read' ? availabilityQuery.data.ranges : EMPTY_RANGES
  const spans = useMemo(() => mergeAvailabilitySpans(ranges), [ranges])

  // The recorder's calendar over the last 90 days: where the newest footage is
  // when the window the operator opened on is empty. A camera recording on
  // motion only is empty most afternoons, and "No recordings" with no way to
  // the footage that does exist reads as a broken player.
  const [nowForCalendar] = useState(() => Date.now())
  const daysQuery = useRecordingGetDaysWithRecordings({
    deviceId,
    provider: RECORDING_SOURCE_DOMINEVO_ADDON,
    fromMs: nowForCalendar - LATEST_LOOKBACK_MS,
    toMs: nowForCalendar,
    tzOffsetMinutes: -new Date(nowForCalendar).getTimezoneOffset(),
  })
  const todayStartMs = dayWindow(new Date(nowForCalendar), nowForCalendar).fromMs
  const latestDayMs =
    daysQuery.data?.read === 'read' ? latestPastDay(daysQuery.data.days, todayStartMs) : null
  const latestDayWindow = useMemo(
    () => (latestDayMs === null ? null : dayWindow(new Date(latestDayMs), latestDayMs + DAY_MS)),
    [latestDayMs],
  )
  const latestAvailability = useRecordingGetAvailability(
    {
      deviceId,
      provider: RECORDING_SOURCE_DOMINEVO_ADDON,
      fromMs: latestDayWindow?.fromMs ?? 0,
      toMs: latestDayWindow?.toMs ?? 0,
    },
    { enabled: latestDayWindow !== null },
  )
  const latestFootage = useMemo(
    () =>
      latestAvailability.data?.read === 'read'
        ? pickLatestFootage(mergeAvailabilitySpans(latestAvailability.data.ranges))
        : null,
    [latestAvailability.data],
  )

  const buckets = useMemo(
    () =>
      densityRowsToBuckets(
        densityPoints === undefined
          ? (eventDensityQuery.data ?? [])
          : densityPointsToRows(densityPoints, view.fromMs, view.toMs, bucketMs),
        view.fromMs,
        bucketMs,
      ),
    [densityPoints, eventDensityQuery.data, view.fromMs, view.toMs, bucketMs],
  )

  // Selection uses logical bucket index (stable across background refetches)
  // rather than array position, because the buckets array is now sparse.
  const selected =
    selectedBucket !== null ? buckets.find((b) => b.index === selectedBucket) : undefined

  // Drill-down: three per-bucket queries enabled only when a bucket is selected.
  const drillEnabled = selected !== undefined
  // Clamp the drill window to the view boundary.
  const drillSince = selected?.startMs ?? 0
  const drillUntil = selected ? Math.min(selected.endMs, view.toMs) : 0
  const objectDrill = usePipelineAnalyticsGetObjectEvents(
    {
      deviceId,
      since: drillSince,
      until: drillUntil,
      limit: pageLimit,
      projection: 'slim',
    },
    { enabled: drillEnabled && enabledKinds.has('object') },
  )
  const motionDrill = usePipelineAnalyticsGetMotionEvents(
    {
      deviceId,
      since: drillSince,
      until: drillUntil,
      limit: pageLimit,
      projection: 'slim',
    },
    { enabled: drillEnabled && enabledKinds.has('motion') },
  )
  const audioDrill = usePipelineAnalyticsGetAudioEvents(
    {
      deviceId,
      since: drillSince,
      until: drillUntil,
      limit: pageLimit,
      projection: 'slim',
    },
    { enabled: drillEnabled && enabledKinds.has('audio') },
  )

  // Clips for the drill-down strip: enabled kinds only.
  const bucketClips = useMemo<BucketClip[]>(() => {
    if (!selected) return []
    const out: BucketClip[] = []
    if (enabledKinds.has('object')) {
      for (const e of objectDrill.data ?? []) {
        out.push({
          // `BucketClip.id` is a React key and half of the `event:<id>`
          // playback key, so it stays text; event ids themselves are numbers
          // (D474).
          id: String(e.id),
          timestamp: e.timestamp,
          kind: 'object',
          label: e.label ?? e.className,
          mediaUrl: e.mediaUrl,
        })
      }
    }
    if (enabledKinds.has('motion')) {
      for (const e of motionDrill.data ?? []) {
        out.push({
          // `BucketClip.id` is a React key and half of the `event:<id>`
          // playback key, so it stays text; event ids themselves are numbers
          // (D474).
          id: String(e.id),
          timestamp: e.timestamp,
          kind: 'motion',
          label: t('uiLibrary.recordingTimeline.motionClip', 'Motion ({{count}})', {
            count: e.regionCount,
          }),
          mediaUrl: e.mediaUrl,
        })
      }
    }
    if (enabledKinds.has('audio')) {
      for (const e of audioDrill.data ?? []) {
        out.push({
          // `BucketClip.id` is a React key and half of the `event:<id>`
          // playback key, so it stays text; event ids themselves are numbers
          // (D474).
          id: String(e.id),
          timestamp: e.timestamp,
          kind: 'audio',
          label: e.classification?.className ?? t('uiLibrary.recordingTimeline.audioClip', 'Audio'),
          mediaUrl: e.mediaUrl,
        })
      }
    }
    return out.toSorted((a, b) => b.timestamp - a.timestamp)
  }, [selected, enabledKinds, objectDrill.data, motionDrill.data, audioDrill.data, t])

  // hasMore: any enabled kind returned exactly pageLimit results (more may exist).
  const hasMore = useMemo(() => {
    if (enabledKinds.has('object') && (objectDrill.data?.length ?? 0) === pageLimit) return true
    if (enabledKinds.has('motion') && (motionDrill.data?.length ?? 0) === pageLimit) return true
    if (enabledKinds.has('audio') && (audioDrill.data?.length ?? 0) === pageLimit) return true
    return false
  }, [enabledKinds, objectDrill.data, motionDrill.data, audioDrill.data, pageLimit])

  const handleSeek = useCallback(
    (clickMs: number): void => {
      const target = seekTargetForSpans(clickMs, spans)
      if (!target) return
      setBusyKey(null)
      if (framePushRef.current) {
        // One epoch-ms seek over the control channel — the server feeder
        // locates the segment and frames resume on the live <video>.
        scrubSeek(target.fromMs, 'timeline')
        return
      }
      // Player stopped: start its session and seek once the channel opens.
      setPlayheadMs(target.fromMs)
      submitCommand([{ t: 'seek', epoch: target.fromMs }])
    },
    [spans, scrubSeek, submitCommand],
  )

  // Drag-scrub bindings for the coverage track (frame-push only). Moves are
  // throttled by the controller; release snaps into the nearest recorded span
  // (same policy as a click) and commits ONE `scrubCommit` to the feeder.
  const handleScrubStart = useCallback((): void => {
    beginScrub('timeline')
  }, [beginScrub])
  const handleScrubMove = useCallback(
    (ms: number): void => {
      moveScrub(ms, 'timeline')
    },
    [moveScrub],
  )
  const handleScrubEnd = useCallback(
    (ms: number): void => {
      const target = seekTargetForSpans(ms, spans)
      commitScrub(target?.fromMs ?? ms, 'timeline')
    },
    [spans, commitScrub],
  )

  const handlePlayClip = useCallback(
    (clip: BucketClip): void => {
      if (framePushRef.current) {
        scrubSeek(clip.timestamp - EVENT_PRE_MS, 'timeline')
        return
      }
      setBusyKey(`${clip.kind}:${clip.id}`)
      setPlayheadMs(clip.timestamp)
      submitCommand([{ t: 'seek', epoch: clip.timestamp - EVENT_PRE_MS }])
    },
    [scrubSeek, submitCommand],
  )

  const handleSelectBucket = useCallback((index: number): void => {
    setSelectedBucket((cur) => (cur === index ? null : index))
  }, [])

  // Open on the latest footage, not on an empty "today": once, when today's
  // own window has answered and holds nothing, move to the newest day that
  // does. An operator who has already picked a day is never moved.
  const autoJumpedRef = useRef(false)
  useEffect(() => {
    if (autoJumpedRef.current || navigatedRef.current) return
    if (availabilityQuery.data?.read !== 'read' || spans.length > 0) return
    if (latestDayMs === null || latestFootage === null) return
    autoJumpedRef.current = true
    handleDayChange(new Date(latestFootage.startMs))
    setPlayheadMs(latestFootage.endMs)
  }, [availabilityQuery.data?.read, spans.length, latestDayMs, latestFootage, handleDayChange])

  const jumpToLatest = useCallback((): void => {
    if (latestFootage === null) return
    navigatedRef.current = true
    handleDayChange(new Date(latestFootage.startMs))
    setPlayheadMs(latestFootage.endMs)
  }, [latestFootage, handleDayChange])

  // A neighbouring list asked to play from a moment. Handled once per nonce.
  const handledSeekRef = useRef<number | null>(null)
  useEffect(() => {
    if (seekTo === undefined || handledSeekRef.current === seekTo.nonce) return
    handledSeekRef.current = seekTo.nonce
    navigatedRef.current = true
    handleDayChange(new Date(seekTo.atMs))
    const clip: BucketClip = {
      id: `seek-${String(seekTo.nonce)}`,
      timestamp: seekTo.atMs,
      kind: 'object',
      label: t('uiLibrary.recordingTimeline.eventClip', 'Event'),
    }
    handlePlayClip(clip)
  }, [seekTo, handleDayChange, handlePlayClip, t])

  const coverageLoading = availabilityQuery.isLoading
  const densityLoading = densityPoints === undefined && eventDensityQuery.isLoading
  const drillLoading =
    (objectDrill.isLoading || motionDrill.isLoading || audioDrill.isLoading) && drillEnabled

  // D4 — absolute-time axis ticks (recalculated when view changes)
  const ticks = useMemo(() => axisTicks(view.fromMs, view.toMs, 5), [view.fromMs, view.toMs])

  // Playhead shown on the coverage track: in frame-push mode the drag target
  // wins while scrubbing, else the server's ~1 Hz position; while no
  // session is open, the locally tracked seek head.
  // The frame ON SCREEN (presented clock) beats the hub's send cursor; a drag or
  // a seek still waiting for its first position shows the machine's own epoch.
  const displayPlayheadMs = framePush
    ? scrubbing
      ? selectActiveEpoch(playback)
      : (presentedMs ?? selectActiveEpoch(playback))
    : playheadMs
  const showRateToggle = framePush && (recordedMode === 'playing' || recordedMode === 'paused')

  return (
    <div className="space-y-3">
      {availabilityQuery.isError ? (
        <ErrorBox
          variant="warning"
          message={t(
            'uiLibrary.recordingTimeline.recorderUnavailable',
            'Recorder unavailable — the recording service may not be running for this node.',
          )}
        />
      ) : null}
      {availabilityUnreadable ? (
        <ErrorBox
          variant="warning"
          message={t(
            'uiLibrary.recordingTimeline.availabilityUnreadable',
            "Dominevo could not be asked about this camera's recordings — this bar shows nothing, which is not the same as no footage.",
          )}
        />
      ) : null}
      {recordedCommand.failure !== null ? (
        <ErrorBox variant="warning" message={recordedCommand.failure} />
      ) : null}

      {/* D2: one controls row — the surface's filters, the date and window
          controls, and the frame at the playhead into a training collection
          (including a moment where the model saw nothing; it draws nothing
          without the admin collection list). */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-testid="timeline-bar">
        {toolbar !== undefined ? (
          <div className="flex flex-wrap items-center gap-1.5">{toolbar}</div>
        ) : null}
        <div className="min-w-[16rem] flex-1">
          <TimelineControls
            day={day}
            onDayChange={handleUserDayChange}
            view={view}
            dayBounds={computedDayBounds}
            onViewChange={handleViewChange}
          />
        </div>
        <SendFrameToTrainingButton deviceId={deviceId} epochMs={displayPlayheadMs} />
      </div>

      {/* R9: playback status row — the session is opening, or its control
          channel is open: mode chip + position, pause/resume, Go-Live. */}
      {recorded.channelOpen || recordedCommand.pending ? (
        <div
          data-testid="frame-push-status-row"
          className="flex flex-wrap items-center gap-2 text-caption"
        >
          <span
            data-testid="frame-push-mode-chip"
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold uppercase tracking-wider ${
              framePush && recordedMode !== 'live'
                ? recordedMode === 'error'
                  ? 'bg-danger/15 text-danger'
                  : 'bg-primary/15 text-primary-text'
                : 'bg-background/40 text-foreground-subtle'
            }`}
          >
            {framePush
              ? modeLabel(t, recordedMode)
              : t('uiLibrary.recordingTimeline.startingSession', 'Starting live session…')}
          </span>
          {framePush && recordedPositionMs !== null && !scrubbing ? (
            <span className="tabular-nums text-foreground-subtle">
              {formatLocaleTime(presentedMs ?? recordedPositionMs)}
            </span>
          ) : null}
          {showRateToggle ? (
            <button
              type="button"
              data-testid="frame-push-rate-toggle"
              onClick={handleRateToggle}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-foreground-subtle transition-colors hover:bg-surface-hover hover:text-foreground"
              title={
                recordedMode === 'paused'
                  ? t('uiLibrary.recordingTimeline.resumeTitle', 'Resume playback')
                  : t('uiLibrary.recordingTimeline.pauseTitle', 'Pause playback')
              }
            >
              {recordedMode === 'paused' ? (
                <Play className="h-3 w-3" />
              ) : (
                <Pause className="h-3 w-3" />
              )}
              {recordedMode === 'paused'
                ? t('uiLibrary.recordingTimeline.resume', 'Resume')
                : t('uiLibrary.recordingTimeline.pause', 'Pause')}
            </button>
          ) : null}
          {framePush && recordedMode !== 'live' ? (
            <button
              type="button"
              data-testid="frame-push-go-live"
              onClick={handleGoLive}
              className="inline-flex items-center gap-1 rounded bg-danger/10 px-1.5 py-0.5 font-medium text-danger transition-colors hover:bg-danger/20"
              title={t('uiLibrary.recordingTimeline.liveTitle', 'Return to the live stream')}
            >
              <Radio className="h-3 w-3" />
              {t('uiLibrary.recordingTimeline.goLive', 'Go live')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* D3: wheel-pannable track area */}
      <div ref={trackAreaRef} onWheel={handleWheel} className="space-y-1">
        {/* Coverage track */}
        <div className="space-y-1">
          <div className="text-caption font-semibold uppercase tracking-wider text-foreground-subtle">
            {t('uiLibrary.recordingTimeline.recorded', 'Recorded')}
          </div>
          {coverageLoading ? (
            <div className="h-5 animate-pulse rounded bg-background/40" />
          ) : spans.length === 0 ? (
            <EmptyState
              icon={Film}
              title={
                availabilityUnreadable
                  ? t('uiLibrary.recordingTimeline.notRead', 'This window could not be read.')
                  : latestFootage !== null
                    ? t(
                        'uiLibrary.recordingTimeline.noFootageLatest',
                        'No footage here — latest: {{when}} ({{duration}})',
                        {
                          when: formatLocaleDateTime(latestFootage.endMs, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          }),
                          duration: formatFootageDuration(latestFootage.durationMs),
                        },
                      )
                    : t(
                        'uiLibrary.recordingTimeline.noRecordings',
                        'No recordings for this window.',
                      )
              }
              action={
                latestFootage !== null && !availabilityUnreadable ? (
                  <Button variant="secondary" size="sm" onClick={jumpToLatest}>
                    {t('uiLibrary.recordingTimeline.goToLatest', 'Go to latest footage')}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <CoverageTrack
              windowFrom={view.fromMs}
              windowTo={view.toMs}
              spans={spans}
              playheadMs={displayPlayheadMs}
              onSeek={handleSeek}
              {...(onExportRange === undefined ? {} : { onRangeSelect: onExportRange })}
              {...(framePush
                ? {
                    onScrubStart: handleScrubStart,
                    onScrubMove: handleScrubMove,
                    onScrubEnd: handleScrubEnd,
                  }
                : {})}
            />
          )}
        </div>

        {lanes}

        {/* Event-density heatmap */}
        <div className="space-y-1">
          <div className="text-caption font-semibold uppercase tracking-wider text-foreground-subtle">
            {t('uiLibrary.recordingTimeline.density', 'Events · density')}
          </div>
          {densityLoading ? (
            <div className="h-6 animate-pulse rounded bg-background/40" />
          ) : (
            <EventHeatmap
              windowFrom={view.fromMs}
              windowTo={view.toMs}
              buckets={buckets}
              selectedIndex={selectedBucket}
              onSelectBucket={handleSelectBucket}
            />
          )}
        </div>

        {/* D4 — absolute-time axis */}
        <div className="relative h-3">
          {ticks.map((tick) => (
            <span
              key={tick.pct}
              className="absolute -translate-x-1/2 text-caption text-foreground-subtle"
              style={{ left: `${tick.pct}%` }}
            >
              {tick.label}
            </span>
          ))}
        </div>
      </div>

      {/* Drill-down strip */}
      {selected ? (
        <EventBucketStrip
          clips={bucketClips}
          loading={drillLoading}
          busyKey={recordedCommand.pending ? busyKey : null}
          onPlay={handlePlayClip}
          enabledKinds={enabledKinds}
          onToggleKind={toggleKind}
          hasMore={hasMore}
          onLoadMore={handleLoadMore}
        />
      ) : (
        <p className="text-caption text-foreground-subtle">
          {onExportRange === undefined
            ? null
            : `${t('uiLibrary.recordingTimeline.helpExportRange', 'Shift + drag on the coverage bar to export that range.')} `}
          {t(
            'uiLibrary.recordingTimeline.helpFramePush',
            'Click or drag the coverage bar to play from any point (frames play in the main player above; a stopped player starts), or click a density bar to browse that window’s events.',
          )}
        </p>
      )}
    </div>
  )
}
