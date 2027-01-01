/**
 * MediaPlayerScreen — direct play of one episode or movie. It plays the file as
 * the hub serves it (HTTP Range), resumes from the caller's saved position, skips
 * 10 s either way, offers audio / subtitle tracks and speed, enters picture in
 * picture, writes progress while playing (and on pause and exit) and marks the
 * item watched at the end, then offers the next episode in a card during the
 * credits. Touch: a tap toggles the controls, a double tap on a side third seeks 10 s,
 * a vertical swipe at the right edge is the volume, a sideways one at the top centre the
 * brightness; headphones taken off pause it where the
 * app says so; the bottom row has speed, lock,
 * subtitles and the next episode. Text subtitles are drawn by the app over the picture.
 */
import { MediaPlayerRefusal, playerRefusal } from './MediaPlayerRefusal.js'
import { useCastSheet } from './use-cast-sheet.js'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native'
import Video, { type OnLoadData, type OnProgressData, type VideoRef } from 'react-native-video'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACING } from './media-tokens.js'
import {
  episodeCode,
  isFinished,
  playerTitles,
  startPositionMs,
  SEEK_STEP_MS,
  seekTarget,
} from './media-progress.js'
import {
  failedLoadPosition,
  needsSeek,
  resolveLoadSeek,
  sourceStartMs,
} from './media-player-reload.js'
import { usePlaybackPrefs } from './use-playback-prefs.js'
import { useMediaPrefsStore } from './media-prefs-store.js'
import {
  audioSelection,
  DEFAULT_SPEED,
  speedLabel,
  pipAvailable,
  pipOnLeave,
} from './media-tracks.js'
import { MediaPlayerOverlay } from './MediaPlayerOverlay.js'
import { MediaPlayerSheetStack, type PlayerSheetId } from './MediaPlayerSheetStack.js'
import { MediaPlayerPrompts } from './MediaPlayerPrompts.js'
import {
  PlayerActionButton,
  PlayerTransport,
  SeekHint,
  UnlockLayer,
  VolumeHint,
} from './MediaPlayerControls.js'
import { playerAction, playerActionRows, type PlayerActionId } from './media-player-actions.js'
import { volumeAfterStep, type PlayerKeyAction } from './media-player-keys.js'
import { useDesktopPlayer } from './use-desktop-player.js'
import { MediaVolumeControl } from './MediaVolumeControl.js'
import {
  deviceKind,
  judgePlayability,
  resolutionLabel,
  type Playability,
} from './media-playability.js'
import { sleepStopsAtEnd } from './media-sleep-timer.js'
import { searchLanguage } from './media-online-subtitles.js'
import { useMediaDevice } from './use-media-device.js'
import { CONTROLS_HIDE_MS, usePlayerControls } from './use-player-controls.js'
import { usePlayerSleep } from './use-player-sleep.js'
import { usePlayerSource } from './use-player-source.js'
import { usePlayerStream } from './use-player-stream.js'
import { useLatest } from './use-latest.js'
import { fileSoundOf, streamPlayerOf } from './media-stream.js'
import { usePlayerProgress } from './use-player-progress.js'
import { usePlayerLeave } from './use-player-leave.js'
import { usePlayerWait } from './use-player-wait.js'
import { MediaPlayerWaiting } from './MediaPlayerWaiting.js'
import { usePlayerTracks } from './use-player-tracks.js'
import { MediaSubtitleOverlay } from './MediaSubtitleOverlay.js'
import { sidePanelWidth } from './MediaPlayerSidePanel.js'
import { usePlayerSubtitles } from './use-player-subtitles.js'
import { useSubtitleLook } from './use-subtitle-look.js'
import { playerSubtitleStyle } from './media-subtitle-look.js'
import { useTrickplay } from './use-trickplay.js'
import {
  autoplayDue,
  countdownSeconds,
  creditsSkipVisible,
  introAction,
  enterPlayer,
  nextCardVisible,
  noteAutoplayHandoff,
  resetStreak,
  shouldAskStillWatching,
} from './media-next-episode.js'
import { usePlayerGestures } from './use-player-gestures.js'
import { usePlayerBrightness } from './use-player-brightness.js'
import { usePlayerHeadphones } from './use-player-headphones.js'
import { MediaPlayerPill } from './MediaPlayerPill.js'
import { playerTopBarHeight } from './MediaPlayerBars.js'
import { episodeThumbPath } from './media-watched.js'
import { MEDIA_SUBTITLE_LOOK, MEDIA_SUBTITLE_SETTINGS, playPath } from './media-routes.js'
import {
  useItem,
  useMediaLanguage,
  useMediaProgressWriter,
  useMediaUrls,
  useNextEpisode,
  useProgress,
  useRefreshMedia,
} from './use-media.js'
import { haptics, logger, useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'
import { useMediaNotice } from './use-media-notice.js'
import type { MediaItemDetail } from './media-model.js'
import { useMediaImmersive, useMediaNav } from './use-media-nav.js'

/** A finger that keeps moving keeps the controls up; it is counted at most this often. */
const TOUCH_MOVE_THROTTLE_MS = 300

export { CONTROLS_HIDE_MS }
export interface MediaPlayerScreenProps {
  readonly itemId: string
  /** Start here (0 = from the beginning) instead of at the saved position. */
  readonly startAtMs?: number | null
}

export function MediaPlayerScreen({
  itemId,
  startAtMs = null,
}: MediaPlayerScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const language = useMediaLanguage()
  const insets = useSafeAreaInsets()
  // The picture owns the window: no shell bars, its own controls.
  useMediaImmersive(true)
  const urls = useMediaUrls()
  const item = useItem(itemId)
  const saved = useProgress(itemId)
  // "From the beginning", chosen here because the saved position could not be read: for this title only.
  const [startOverId, setStartOverId] = useState<string | null>(null)
  const askedStartMs = startOverId === itemId ? 0 : startAtMs
  // Until the hub says where the title was left nothing plays: a picture at zero would write its
  // own position over the saved one.
  const positionKnown = askedStartMs !== null || saved.data !== undefined
  const parent = useItem(item.data?.seriesId ?? null)
  const next = useNextEpisode(item.data ?? null)
  // The person's preferences (the hub's, or this device's until it answers).
  const playbackPrefs = usePlaybackPrefs().values
  const autoplayNext = playbackPrefs.autoplayNext
  const hydratePrefs = useMediaPrefsStore((s) => s.hydrate)
  const preferredSubtitle = playbackPrefs.subtitleLanguage
  const stillWatching = playbackPrefs.stillWatching
  const stillWatchingAfter = playbackPrefs.stillWatchingAfter
  const subtitleLook = useSubtitleLook()
  // How much of the window's foot the subtitle sheet covers, once it measured itself.
  const [sheetHeight, setSheetHeight] = useState(0)
  const introSkip = playbackPrefs.introSkip
  const confirm = useConfirm()
  const notice = useMediaNotice()
  const writer = useMediaProgressWriter()
  const refresh = useRefreshMedia()

  const videoRef = useRef<VideoRef | null>(null)
  const [paused, setPaused] = useState(false)
  const progress = usePlayerProgress(itemId, writer)
  const { positionMs, durationMs, latest, flush, sentTo, reached } = progress
  const [ended, setEnded] = useState(false)
  // The picture was given up: the player reported an error, or the file did not come in time.
  const [gaveUp, setGaveUp] = useState<'failed' | 'too-long' | null>(null)
  // A TV took the title: this player lets the file go and never comes back to it.
  const [sentToTv, setSentToTv] = useState(false)
  // The person asked to try a file this kind of device is listed as never playing.
  const [tryAnyway, setTryAnyway] = useState(false)
  const controls = usePlayerControls({ playing: !paused && !ended })
  const [speed, setSpeed] = useState(DEFAULT_SPEED)
  // The one sheet open from the rows, if any.
  const [sheet, setSheet] = useState<PlayerSheetId | null>(null)
  const [locked, setLocked] = useState(false)
  const [nextDismissed, setNextDismissed] = useState(false)
  // A computer's own level: the browser has no device volume to set.
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  // "Automatic" jumps over the intro once per playback.
  const introAutoSkipped = useRef(false)
  // Episodes that started by themselves in a row, this one included; a touch zeroes it.
  const autoplayed = useRef<number | null>(null)
  if (autoplayed.current === null) autoplayed.current = enterPlayer()
  const endHandled = useRef(false)
  const loadedFor = useRef<string | null>(null)
  /** Where the title is once it was loaded here; `null` before: its start is then the first load's to say. */
  const reachedMs = (): number | null =>
    loadedFor.current === itemId ? latest.current.positionMs : null
  const file = item.data?.file ?? null
  const verdict = judgePlayability(file, Platform.OS)
  // A file known never to play is asked of the hub as a stream; one that failed, once, too.
  const streamPlayer = streamPlayerOf(Platform.OS)
  const never = verdict.verdict === 'cannot' && !tryAnyway && streamPlayer !== null
  const [fellBackId, setFellBackId] = useState<string | null>(null)
  const onStream = never || fellBackId === itemId
  const fileSound = useMemo(() => fileSoundOf(item.data?.file), [item.data?.file])
  // A browser lists no rendition of a stream: there the subtitle files stay beside the video.
  const filesBeside = Platform.OS === 'web'
  const tracks = usePlayerTracks({
    itemId,
    seriesId: item.data === undefined ? undefined : (item.data?.seriesId ?? null),
    positionMs: reachedMs,
    fileSound: onStream ? fileSound.tracks : null,
    filesBeside,
  })
  const { audioTracks, textTracks, audio, text, externalId, delayMs, reloadAt } = tracks

  useEffect(() => {
    void hydratePrefs()
  }, [hydratePrefs])

  const { width: windowWidth, height: windowHeight } = useWindowDimensions()
  const screenMinSide = Math.min(windowWidth, windowHeight)
  // A computer: one bottom row, the keyboard, full screen. A touched browser keeps the touch player.
  const device = useMediaDevice()
  const wide = device.computer

  // Where a TV would start; not known, and never zero instead, until the saved position answered.
  const castPositionMs =
    durationMs > 0
      ? progress.handOverMs
      : startPositionMs(askedStartMs, saved.data, item.data?.durationMs ?? null)
  const releaseStream = useRef<() => void>(() => undefined)
  // A TV took the title: this device stops its own picture and the remote takes the player's place.
  const cast = useCastSheet({
    replace: true,
    position: castPositionMs === null ? null : { itemId, positionMs: castPositionMs },
    onStarted: () => {
      flush()
      setPaused(true)
      setSentToTv(true)
      releaseStream.current()
    },
  })

  const showControls = controls.show

  // Any touch ends the streak of autoplayed episodes and keeps the controls up a while longer.
  const keepControls = controls.keep
  const touched = useCallback((): void => {
    resetStreak()
    autoplayed.current = 0
    keepControls()
  }, [keepControls])
  // A finger that drags (a slider, the volume swipe) is still touching.
  const lastTouchMove = useRef(0)
  const touchMoved = useCallback((): void => {
    const now = Date.now()
    if (now - lastTouchMove.current < TOUCH_MOVE_THROTTLE_MS) return
    lastTouchMove.current = now
    touched()
  }, [touched])

  const headphones = usePlayerHeadphones({
    itemId,
    paused,
    ended,
    elsewhere: sentToTv,
    onPause: () => {
      flush()
      setPaused(true)
      showControls()
    },
    onResume: () => setPaused(false),
  })
  const forgetHeadphones = headphones.forget
  usePlayerLeave({
    flush,
    refresh,
    screenMinSide,
    onCovered: () => {
      forgetHeadphones()
      flush()
      setPaused(true)
      showControls()
    },
  })
  const brightness = usePlayerBrightness({ elsewhere: sentToTv })

  // A clock sleep timer pauses the picture once, when it runs out.
  const sleeper = usePlayerSleep({
    itemId,
    positionMs,
    onDue: () => {
      forgetHeadphones()
      flush()
      setPaused(true)
      showControls()
    },
  })
  const sleep = sleeper.timer

  const detail = item.data ?? null
  const nextEpisode = next.data ?? null
  const chapters = detail?.chapters ?? NO_CHAPTERS
  const intro = detail?.markers.intro ?? null
  const credits = detail?.markers.credits ?? null
  // On a stream a subtitle file is one of its renditions, listed with the others, but in a browser.
  const externalSubtitles =
    onStream && !filesBeside ? NO_EXTERNAL : (detail?.externalSubtitles ?? NO_EXTERNAL)
  const trickplay = useTrickplay(detail?.trickplay, urls)
  const externalSub = externalSubtitles.find((sub) => sub.id === externalId) ?? null
  const startAt = (): number =>
    sourceStartMs({
      reloadAt: reloadAt.current,
      reachedMs: reachedMs(),
      durationMs: detail?.durationMs ?? null,
      resumeAt: (length) => startPositionMs(askedStartMs, saved.data, length),
    })
  const stream = usePlayerStream({
    itemId,
    player: streamPlayer,
    never,
    ready:
      detail !== null &&
      detail.playPath !== null &&
      positionKnown &&
      urls.settled &&
      tracks.settled &&
      !sentToTv,
    sound: audio === null ? null : fileSound.fileIndexOf(audio),
    firstSound: fileSound.first,
    urls,
    onSubtitles: tracks.setRenditions,
    positionMs: startAt,
    onReopen: () => keepPlace(),
    // The file's own source was already dropped when the question was asked, or never built.
    onGiveUp: () => {
      keepPlace()
      setGaveUp('failed')
    },
  })
  releaseStream.current = stream.release
  const streamLoaded = useLatest(stream.loaded)
  const playback = usePlayerSource({
    itemId,
    playPath: detail?.playPath ?? null,
    urls,
    waiting: !positionKnown || sentToTv || stream.covers,
    startAt,
    externalSub,
    delayMs,
    stream: stream.covers ? stream.source : undefined,
  })
  const source = stream.covers && sentToTv ? null : playback.source
  const subtitles = usePlayerSubtitles({
    file:
      externalSub === null
        ? null
        : {
            id: externalSub.id,
            url: playback.subtitleUrl,
            headers:
              playback.subtitleUrl === null ? undefined : urls.headersFor(playback.subtitleUrl),
          },
    streamUrl: stream.covers && !filesBeside ? (source?.uri ?? null) : null,
    rendition: tracks.reportedName,
    text,
    textTracks,
    streams: file?.streams ?? NO_STREAMS,
    positionMs,
  })
  const panelWidth =
    sheet === 'subtitle' ? sidePanelWidth({ width: windowWidth, height: windowHeight }) : 0
  const videoStream = file?.streams.find((s) => s.kind === 'video')
  const loadFailed =
    item.isError || (item.isSuccess && (detail === null || detail.playPath === null))
  // Why there is no picture to control, if so: only leaving is a key's to do then.
  const refusal = playerRefusal({
    supported: playback.supported,
    loadFailed,
    stopped: stream.stopped,
    failed: gaveUp === 'failed',
    tooLong: gaveUp === 'too-long',
    verdict: stream.covers ? PLAYS : verdict,
    tryAnyway,
    positionFailed: !positionKnown && saved.isError,
  })

  // Retry comes back to where the picture was, not to the start.
  const keepPlace = (): void => {
    reloadAt.current = failedLoadPosition(reloadAt.current, reachedMs())
    flush()
  }
  const giveUp = (why: 'failed' | 'too-long'): void => {
    keepPlace()
    setGaveUp(why)
    stream.release()
    playback.failed()
  }
  const wait = usePlayerWait({
    itemId,
    source: refusal === null ? source : null,
    running: !paused && !ended,
    positionMs: () => latest.current.positionMs,
    onOpened: progress.newSource,
    onExceeded: () => giveUp('too-long'),
  })

  const handOverSleep = sleeper.handOver
  const goNext = useCallback(
    (auto: boolean): void => {
      if (nextEpisode === null) return
      forgetHeadphones()
      flush()
      // Leaving in the credits counts as watched; the end of the file already marked it.
      const { positionMs: at, durationMs: length, arrived } = latest.current
      if (!ended && arrived && isFinished(at, length)) void writer.markWatched(itemId, true)
      if (auto) noteAutoplayHandoff()
      // "Stop in 30 minutes" was not about this episode: the next one runs under it too.
      handOverSleep(nextEpisode.id)
      nav.replace(playPath(nextEpisode.id))
    },
    [nextEpisode, ended, itemId, flush, nav, writer, handOverSleep, forgetHeadphones],
  )

  // The end of the file opens the next episode, unless the person closed the card or "Still watching?" asks first.
  useEffect(() => {
    const due = ended || autoplayDue(positionMs, durationMs, credits)
    if (!due || nextEpisode === null || !autoplayNext || nextDismissed || endHandled.current) return
    // "Stop at the end of this episode": the next one does not start by itself.
    if (sleepStopsAtEnd(sleep)) return
    endHandled.current = true
    if (
      shouldAskStillWatching({
        enabled: stillWatching,
        after: stillWatchingAfter,
        autoplayed: autoplayed.current ?? 0,
      })
    ) {
      void confirm({
        title: t('media.player.stillWatching'),
        message: t('media.player.stillWatchingBody'),
        confirmLabel: t('media.player.stillWatchingContinue'),
        cancelLabel: t('media.player.stillWatchingStop'),
      }).then((yes) => {
        if (!yes) return
        touched()
        goNext(false)
      })
      return
    }
    goNext(true)
  }, [
    ended,
    positionMs,
    durationMs,
    credits,
    nextEpisode,
    autoplayNext,
    nextDismissed,
    stillWatching,
    stillWatchingAfter,
    confirm,
    goNext,
    t,
    touched,
    sleep,
  ])

  const { picture } = wait
  const seekTo = useCallback(
    (ms: number, byPerson = true): void => {
      // Before the file loaded there is nowhere to jump: the player would do it after its own start.
      if (!picture.isLoaded()) return
      if (byPerson) forgetHeadphones()
      videoRef.current?.seek(ms / 1000)
      picture.sought(ms)
      sentTo(ms, byPerson)
    },
    [picture, sentTo, forgetHeadphones],
  )

  const { onAudioTracks, onTextTracks } = tracks
  const { loaded: lengthKnown, startsAt, finished } = progress
  const givenStartMs = source?.startPosition ?? 0
  const onLoad = useCallback(
    (data: OnLoadData): void => {
      const duration = Math.round(data.duration * 1000)
      const start = startPositionMs(askedStartMs, saved.data, duration)
      // No source is given before the start is known; without a duration nothing is reported either.
      if (start === null) return
      picture.loaded()
      streamLoaded()
      lengthKnown(duration)
      onAudioTracks(data)
      onTextTracks(data)
      const load = resolveLoadSeek(reloadAt.current, loadedFor.current === itemId, start)
      if (load.consumeReload) reloadAt.current = null
      if (load.markLoaded) loadedFor.current = itemId
      const wanted = load.seekMs ?? (load.markLoaded ? 0 : null)
      if (wanted === null) return
      if (needsSeek(wanted, givenStartMs)) videoRef.current?.seek(wanted / 1000)
      picture.startsAt(wanted)
      startsAt(wanted)
    },
    [
      itemId,
      saved.data,
      picture,
      startsAt,
      lengthKnown,
      givenStartMs,
      askedStartMs,
      onAudioTracks,
      onTextTracks,
      reloadAt,
      streamLoaded,
    ],
  )

  // A progress event of a paused player (a seek) is a position, not a playback.
  const running = useRef(true)
  running.current = !paused && !ended
  const onProgress = useCallback(
    (data: OnProgressData): void => {
      const pos = Math.round(data.currentTime * 1000)
      // Where the player still is on its way to where it was asked to be is not the picture's place.
      const at = picture.moved(pos)
      if (at === null || !reached(pos, running.current, at)) return
      logger.warn('media', 'playback did not resume', {
        itemId,
        positionMs: pos,
      })
      notice({ title: t('media.player.notResumed') })
    },
    [picture, reached, itemId, notice, t],
  )

  const onEnd = useCallback((): void => {
    setEnded(true)
    showControls()
    // A file that ended without having run was not watched.
    if (latest.current.arrived) finished()
  }, [latest, finished, showControls])

  // Inside the intro: nothing, the button, or one jump by itself (the device's setting).
  const introNow = introAction({
    mode: introSkip,
    positionMs,
    // Not before the file loaded: the position is not the start yet, and nothing can be jumped in.
    intro: durationMs > 0 ? intro : null,
    autoSkipped: introAutoSkipped.current,
  })
  useEffect(() => {
    if (introNow !== 'skip' || intro === null) return
    introAutoSkipped.current = true
    seekTo(intro.endSec * 1000, false)
  }, [introNow, intro, seekTo])

  // "Skip credits" on a film: it is over, as if the file had ended.
  const finish = (): void => {
    haptics.tap()
    finished()
    nav.back()
  }

  const togglePause = (): void => {
    haptics.tap()
    forgetHeadphones()
    if (ended) {
      setEnded(false)
      endHandled.current = false
      seekTo(0)
      setPaused(false)
      return
    }
    if (!paused) flush()
    setPaused(!paused)
  }

  const enterPip = (): void => {
    haptics.tap()
    void videoRef.current?.enterPictureInPicture()
  }

  const close = (): void => {
    haptics.tap()
    nav.back()
  }

  const onKey = (action: PlayerKeyAction): void => {
    if (refusal !== null) {
      if (action.kind === 'exit') close()
      return
    }
    touched()
    controls.show()
    switch (action.kind) {
      case 'toggle':
        togglePause()
        return
      case 'seek':
        seekTo(seekTarget(latest.current.positionMs, action.deltaMs, latest.current.durationMs))
        return
      case 'volume':
        setMuted(false)
        setVolume((level) => volumeAfterStep(level, action.delta))
        return
      case 'mute':
        setMuted((m) => !m)
        return
      case 'subtitles':
        setSheet('subtitle')
        return
      case 'next':
        goNext(false)
        return
      case 'exit':
        if (panelWidth > 0) setSheet(null)
        else if (keysOpen) setKeysOpen(false)
        else close()
        return
      case 'fullscreen':
        return
    }
  }
  const desktop = useDesktopPlayer({
    enabled: wide,
    context: {
      // the panel beside the picture is not a dialog: the keys keep working, Escape closes it
      sheetOpen: cast.isOpen || (sheet !== null && panelWidth === 0),
      locked,
    },
    onAction: onKey,
    onPointer: () => {
      touched()
      controls.show()
    },
  })

  const gestures = usePlayerGestures({
    enabled: !locked,
    // With a pointer the controls follow its moves, so a click is play / pause.
    onSingle: wide ? togglePause : controls.toggle,
    onSeek: (direction) => {
      haptics.tap()
      seekTo(
        seekTarget(latest.current.positionMs, direction * SEEK_STEP_MS, latest.current.durationMs),
      )
    },
    onDouble: wide ? desktop.toggleFullscreen : undefined,
    insets,
    barHeight:
      (controls.shown || wait.waiting || stream.asking) && !locked
        ? playerTopBarHeight(insets.top)
        : 0,
    brightness,
  })

  const openCast = (): void => cast.open({ itemId, title: detail?.title ?? '' })
  if (refusal !== null) {
    const retry = (): void => {
      if (!positionKnown) void saved.refetch()
      if (refusal === 'position-unknown') return
      setGaveUp(null)
      setFellBackId(null)
      stream.reset()
      void item.refetch()
      playback.remint()
    }
    // Nothing of the way so far counts: neither the place a Retry would go to nor the one held.
    const startOver = (): void => {
      setStartOverId(itemId)
      if (refusal === 'position-unknown') return
      reloadAt.current = null
      loadedFor.current = null
      progress.startOver()
      playback.rebuild()
      retry()
    }
    return (
      <>
        <MediaPlayerRefusal
          reason={refusal}
          top={insets.top}
          itemKind={detail?.kind ?? 'video'}
          device={deviceKind(
            Platform.OS,
            Platform.OS === 'web' ? windowWidth : screenMinSide,
            device.finePointer,
          )}
          platform={Platform.OS}
          file={file}
          // A stream that failed is a plain failure: the file's format was dealt with.
          verdict={refusal === 'failed' && never ? PLAYS : verdict}
          // A file that plays on this device and failed is told as it failed: the hub having no
          // stream of it just then is not why.
          why={refusal === 'failed' && verdict.verdict !== 'cannot' ? null : stream.why}
          onCast={cast.offered && detail !== undefined && detail !== null ? openCast : null}
          onRetry={retry}
          onTryAnyway={() => setTryAnyway(true)}
          onStartOver={startOver}
          onClose={close}
        />
        {cast.sheet}
      </>
    )
  }

  // Waiting in front of a black page, the way out stays in sight.
  const waiting = wait.waiting || stream.asking
  const controlsShown = controls.shown || waiting
  const skipBy = (deltaMs: number): void => {
    haptics.tap()
    seekTo(seekTarget(latest.current.positionMs, deltaMs, latest.current.durationMs))
  }
  const actionState = {
    wide,
    hasChapters: chapters.length > 0,
    hasNext: nextEpisode !== null,
    sleeping: sleep.kind !== 'off',
    pip: wide ? desktop.pipAvailable : pipAvailable(Platform.OS),
    cast: cast.offered,
    fullscreenAvailable: desktop.fullscreenAvailable,
    fullscreen: desktop.fullscreen,
    keysOpen,
  }
  const onAction: Readonly<Record<PlayerActionId, () => void>> = {
    cast: openCast,
    tracks: () => setSheet('tracks'),
    pip: enterPip,
    speed: () => setSheet('speed'),
    lock: () => {
      controls.hide()
      setLocked(true)
    },
    'subtitle-style': () => setSheet('subtitle'),
    sleep: () => setSheet('sleep'),
    chapters: () => setSheet('chapters'),
    next: () => goNext(false),
    keys: () => setKeysOpen((open) => !open),
    fullscreen: desktop.toggleFullscreen,
  }
  const rows = playerActionRows(actionState)
  const draw = (id: PlayerActionId) =>
    playerAction(id, t, actionState, {
      speed: speedLabel(speed),
      on: onAction,
    })
  const topActions = rows.top.map(draw)
  const bottomActions = rows.bottom.map(draw)
  const transport = (
    <PlayerTransport
      playing={!paused && !ended}
      onBack={() => skipBy(-SEEK_STEP_MS)}
      onToggle={togglePause}
      onForward={() => skipBy(SEEK_STEP_MS)}
      form={wide ? 'row' : 'centre'}
    />
  )
  const { title, subtitle } = playerTitles(detail, parent.data?.title ?? null)
  return (
    <View
      style={[styles.page, { backgroundColor: colors.mediaBlack }]}
      testID="media-player-page"
      onTouchStart={touched}
      onTouchMove={touchMoved}
    >
      {source !== null ? (
        <Video
          ref={videoRef}
          source={source}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          controls={false}
          paused={paused || ended}
          rate={speed}
          // A stream carries the one sound track it was asked for.
          selectedAudioTrack={audioSelection(onStream ? null : audio)}
          selectedTextTrack={subtitles.selectedTextTrack}
          // where the phone draws the captions itself, the person's size still applies
          subtitleStyle={playerSubtitleStyle(Platform.OS, subtitleLook.look.size)}
          onAudioTracks={onAudioTracks}
          onTextTracks={onTextTracks}
          allowsExternalPlayback
          enterPictureInPictureOnLeave={pipOnLeave(Platform.OS, paused, ended)}
          {...(wide ? { volume: muted ? 0 : volume, muted } : {})}
          progressUpdateInterval={500}
          onLoad={onLoad}
          onProgress={onProgress}
          onBuffer={wait.onBuffer}
          onEnd={onEnd}
          onAudioBecomingNoisy={headphones.disconnected}
          onPictureInPictureStatusChanged={(status) => {
            headphones.pictureInPicture(status)
            subtitles.onPictureInPicture(status)
          }}
          onExternalPlaybackChange={subtitles.onExternalPlayback}
          onError={(e: unknown) => {
            logger.warn('media', 'playback failed', {
              itemId,
              error: String(e),
            })
            const fromFile = !stream.covers
            if (!stream.failed()) giveUp('failed')
            else if (fromFile) {
              setFellBackId(itemId)
              playback.failed()
            }
          }}
        />
      ) : null}

      {sentToTv ? null : (
        <MediaSubtitleOverlay
          cues={subtitles.cues}
          positionMs={positionMs}
          running={!paused && !ended && !waiting}
          speed={speed}
          look={subtitleLook.look}
          window={{ width: windowWidth, height: windowHeight }}
          video={
            videoStream?.width != null && videoStream.height != null
              ? { width: videoStream.width, height: videoStream.height }
              : null
          }
          insets={insets}
          panelWidth={panelWidth}
          reserved={sheet === 'subtitle' && panelWidth === 0 ? sheetHeight : 0}
        />
      )}

      <View
        accessibilityLabel={t('media.player.toggleControls')}
        style={StyleSheet.absoluteFill}
        onLayout={gestures.onLayout}
        {...gestures.handlers}
      />
      <SeekHint hint={gestures.seekHint} />
      <VolumeHint level={gestures.volume} insetRight={insets.right} />

      {locked ? (
        <UnlockLayer top={insets.top + SPACING.md} onUnlock={() => setLocked(false)} />
      ) : null}

      {/* the subtitle choices leave the picture clear, so a look can be judged on it */}
      {controlsShown && !locked && sheet !== 'subtitle' ? (
        <MediaPlayerOverlay
          computer={wide}
          insets={insets}
          title={title}
          subtitle={subtitle}
          resolution={resolutionLabel(file)}
          onClose={close}
          topActions={topActions}
          bottomActions={bottomActions}
          transport={transport}
          topPassTouches={brightness.enabled}
          leading={
            <>
              {rows.leadingNext ? <PlayerActionButton action={draw('next')} /> : null}
              <MediaVolumeControl
                level={volume}
                muted={muted}
                onLevel={(level) => {
                  setMuted(false)
                  setVolume(level)
                }}
                onToggleMute={() => setMuted((m) => !m)}
              />
            </>
          }
          seek={{
            positionMs,
            durationMs,
            onSeek: seekTo,
            chapters,
            trickplay,
            onScrubbing: controls.hold,
          }}
        />
      ) : null}

      <MediaPlayerWaiting visible={waiting} />

      <MediaPlayerPill
        brightness={brightness.level}
        headphones={headphones.notice}
        insetTop={insets.top}
        belowBar={controlsShown && !locked}
      />

      <MediaPlayerPrompts
        insets={insets}
        controlsShown={controlsShown}
        next={
          nextEpisode !== null &&
          !locked &&
          nextCardVisible({
            positionMs,
            durationMs,
            ended,
            hasNext: true,
            dismissed: nextDismissed,
            credits,
          })
            ? {
                label: `${episodeCode(nextEpisode)} · ${nextEpisode.title}`,
                thumb: urls.resolve(episodeThumbPath(nextEpisode, parent.data ?? null)),
                headersFor: urls.headersFor,
                // "Stop at the end of this episode": nothing counts down to the next one.
                seconds:
                  autoplayNext && !sleepStopsAtEnd(sleep)
                    ? countdownSeconds(positionMs, durationMs, credits)
                    : null,
                onPlay: () => goNext(false),
                onDismiss: () => setNextDismissed(true),
              }
            : null
        }
        onSkipIntro={
          intro !== null && !locked && introNow === 'button'
            ? () => seekTo(intro.endSec * 1000)
            : null
        }
        onSkipCredits={
          !locked &&
          creditsSkipVisible({
            positionMs,
            credits,
            hasNext: nextEpisode !== null,
            ended,
          })
            ? finish
            : null
        }
        keys={
          wide && keysOpen && !locked
            ? {
                hasNext: nextEpisode !== null,
                onClose: () => setKeysOpen(false),
              }
            : null
        }
      />

      <MediaPlayerSheetStack
        open={sheet}
        onOpen={setSheet}
        itemId={itemId}
        audioTracks={audioTracks}
        textTracks={textTracks}
        audio={audio}
        text={text}
        externalSubtitles={externalSubtitles}
        externalSub={externalSub}
        delayMs={delayMs}
        onAudio={tracks.pickAudio}
        onText={tracks.pickText}
        onExternal={(id, language) => {
          tracks.pickExternal(id, language)
          // The sheet lists no files on a stream: this one was just found, and a stream opened
          // again carries it.
          if (onStream && !filesBeside) stream.refresh()
        }}
        onDelay={tracks.changeDelay}
        speed={speed}
        onSpeed={setSpeed}
        subtitleLook={subtitleLook}
        subtitleDrawing={subtitles.drawing}
        panelWidth={panelWidth}
        onSubtitleSheetHeight={setSheetHeight}
        onSubtitleLook={() => {
          setSheet(null)
          nav.open(MEDIA_SUBTITLE_LOOK)
        }}
        sleep={sleep}
        onSleep={sleeper.set}
        hasNext={nextEpisode !== null}
        chapters={chapters}
        positionMs={positionMs}
        onSeek={seekTo}
        onlineLanguage={searchLanguage(preferredSubtitle, language)}
        onOpenSettings={() => nav.open(MEDIA_SUBTITLE_SETTINGS)}
      />
      {cast.sheet}
    </View>
  )
}

/** A file the hub delivers is not judged: what plays is the stream. */
const PLAYS: Playability = { verdict: 'plays' }
const NO_CHAPTERS: NonNullable<MediaItemDetail['chapters']> = []
const NO_EXTERNAL: NonNullable<MediaItemDetail['externalSubtitles']> = []
const NO_STREAMS: NonNullable<MediaItemDetail['file']>['streams'] = []

const styles = StyleSheet.create({
  page: { flex: 1 },
})
