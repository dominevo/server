/**
 * MediaPlayerScreen — direct play of one episode or movie. It plays the file as
 * the hub serves it (HTTP Range), resumes from the caller's saved position, skips
 * 10 s either way, offers audio / subtitle tracks and speed, enters picture in
 * picture, writes progress while playing (and on pause and exit) and marks the
 * item watched at the end, then offers the next episode in a card during the
 * credits. Touch: a tap toggles the controls, a double tap on a side third seeks 10 s,
 * a vertical swipe on the right half is the volume; the bottom row has speed, lock,
 * subtitle size and the next episode.
 */
import { MediaCannotPlay } from './MediaCannotPlay.js'
import { useCastSheet } from './use-cast-sheet.js'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState, Platform, StyleSheet, View, useWindowDimensions } from 'react-native'
import Video, {
  type OnAudioTracksData,
  type OnLoadData,
  type OnProgressData,
  type OnTextTracksData,
  type VideoRef,
} from 'react-native-video'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SPACING, withAlpha } from './media-tokens.js'
import {
  episodeCode,
  isFinished,
  resumePositionMs,
  SEEK_STEP_MS,
  seekTarget,
} from './media-progress.js'
import { reloadPositionFor, resolveLoadSeek } from './media-player-reload.js'
import { bindBackgroundFlush } from './media-background-flush.js'
import { createProgressReporter } from './media-progress-reporter.js'
import { useMediaPrefsStore } from './media-prefs-store.js'
import {
  applyPreferences,
  audioSelection,
  DEFAULT_SPEED,
  speedLabel,
  pipAvailable,
  pipOnLeave,
  type PlayerTrack,
  subtitleStyleAvailable,
  subtitleStyleFor,
  textSelection,
} from './media-tracks.js'
import { MediaTrackSheet } from './MediaTrackSheet.js'
import { PlayerSeekBar, PlayerTopBar } from './MediaPlayerBars.js'
import { MediaNextCard } from './MediaNextCard.js'
import { MediaSkipIntro } from './MediaSkipIntro.js'
import {
  PlayerActionButton,
  PlayerActions,
  PlayerTransport,
  SeekHint,
  UnlockLayer,
  VolumeHint,
} from './MediaPlayerControls.js'
import { playerAction, playerActionRows, type PlayerActionId } from './media-player-actions.js'
import { volumeAfterStep, type PlayerKeyAction } from './media-player-keys.js'
import { embeddedTracks, toPlayerTrack } from './media-player-tracks.js'
import { useDesktopPlayer } from './use-desktop-player.js'
import { MediaVolumeControl } from './MediaVolumeControl.js'
import { MediaKeysPanel } from './MediaKeysPanel.js'
import {
  MediaChaptersSheet,
  MediaSleepSheet,
  MediaSpeedSheet,
  MediaSubtitleSheet,
} from './MediaPlayerSheets.js'
import {
  deviceKind,
  judgePlayability,
  otherPlatformsThatPlay,
  resolutionLabel,
} from './media-playability.js'
import { cannotPlayCopy } from './media-playability-text.js'
import {
  SLEEP_OFF,
  sleepChoiceOf,
  sleepChoices,
  sleepDue,
  sleepMinutesLeft,
  sleepStopsAtEnd,
  startSleep,
  type SleepTimer,
} from './media-sleep-timer.js'
import { MediaOnlineSubtitleSheet } from './MediaOnlineSubtitleSheet.js'
import { searchLanguage } from './media-online-subtitles.js'
import { chapterIndexAt } from './media-chapters.js'
import {
  externalSelection,
  externalSubtitlePath,
  externalTextTrack,
  withExternalTrack,
} from './media-subtitles.js'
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
import { episodeThumbPath } from './media-watched.js'
import { MEDIA_SETTINGS, playPath } from './media-routes.js'
import { authedSource, linksNeedRemint, pageOrigin, playsViaLinks } from './media-urls.js'
import {
  useItem,
  useMediaLanguage,
  useMediaProgressWriter,
  useMediaUrls,
  useNextEpisode,
  usePlaybackLinks,
  useProgress,
  useRefreshMedia,
} from './use-media.js'
import { haptics, kitOrientation, logger, useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'
import type { MediaItemDetail } from './media-model.js'
import { useMediaImmersive, useMediaNav } from './use-media-nav.js'

/** The shortest side from which a screen is a tablet, which keeps its free rotation after the player. */
const TABLET_MIN_SIDE = 768
/** A web window at least this wide is a computer: one bottom row, keyboard, full screen. */
const WIDE_MIN_WIDTH = 720

/** The keys panel sits this far under the top bar. */
const KEYS_PANEL_TOP = 92

/** The controls fade after this long while playing. */
export const CONTROLS_HIDE_MS = 3_500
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
  const parent = useItem(item.data?.seriesId ?? null)
  const next = useNextEpisode(item.data ?? null)
  const autoplayNext = useMediaPrefsStore((s) => s.autoplayNext)
  const hydratePrefs = useMediaPrefsStore((s) => s.hydrate)
  const preferredAudio = useMediaPrefsStore((s) => s.audioLanguage)
  const preferredSubtitle = useMediaPrefsStore((s) => s.subtitleLanguage)
  const stillWatching = useMediaPrefsStore((s) => s.stillWatching)
  const stillWatchingAfter = useMediaPrefsStore((s) => s.stillWatchingAfter)
  const subtitleSize = useMediaPrefsStore((s) => s.subtitleSize)
  const setSubtitleSize = useMediaPrefsStore((s) => s.setSubtitleSize)
  const introSkip = useMediaPrefsStore((s) => s.introSkip)
  const confirm = useConfirm()
  const prefsHydrated = useMediaPrefsStore((s) => s.hydrated)
  const writer = useMediaProgressWriter()
  const refresh = useRefreshMedia()

  const videoRef = useRef<VideoRef | null>(null)
  const [paused, setPaused] = useState(false)
  const [positionMs, setPositionMs] = useState(0)
  const [durationMs, setDurationMs] = useState(0)
  const [controls, setControls] = useState(true)
  const [ended, setEnded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [audioTracks, setAudioTracks] = useState<readonly PlayerTrack[]>([])
  const [textTracks, setTextTracks] = useState<readonly PlayerTrack[]>([])
  const [audio, setAudio] = useState<number | null>(null)
  const [text, setText] = useState<number | null>(null)
  const [speed, setSpeed] = useState(DEFAULT_SPEED)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [speedOpen, setSpeedOpen] = useState(false)
  const [subtitleOpen, setSubtitleOpen] = useState(false)
  const [onlineOpen, setOnlineOpen] = useState(false)
  const [chaptersOpen, setChaptersOpen] = useState(false)
  // The external subtitle file shown (instead of an embedded track) and its delay, for this playback.
  const [externalId, setExternalId] = useState<string | null>(null)
  const [delayMs, setDelayMs] = useState(0)
  const [locked, setLocked] = useState(false)
  const [nextDismissed, setNextDismissed] = useState(false)
  const [sleep, setSleep] = useState<SleepTimer>(SLEEP_OFF)
  const [sleepOpen, setSleepOpen] = useState(false)
  // A computer's own level: the browser has no device volume to set.
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  // Bumped by every touch and pointer move: the controls fade this long after the last one.
  const [activity, setActivity] = useState(0)
  // "Automatic" jumps over the intro once per playback.
  const introAutoSkipped = useRef(false)
  // Episodes that started by themselves in a row, this one included; a touch zeroes it.
  const autoplayed = useRef<number | null>(null)
  if (autoplayed.current === null) autoplayed.current = enterPlayer()
  const endHandled = useRef(false)
  // A pick in the sheet wins over the preferred languages for the rest of this playback.
  const pickedTracks = useRef(false)
  const loadedFor = useRef<string | null>(null)
  const latest = useRef({ positionMs: 0, durationMs: 0 })
  // A change of the external subtitle reloads the source: where to be again once it has loaded.
  const reloadAt = useRef<number | null>(null)

  useEffect(() => {
    void hydratePrefs()
  }, [hydratePrefs])

  // Free rotation while playing; leaving restores the portrait lock on a phone only
  // (the lock is app-wide — the same rule as the camera wall).
  const { width: windowWidth, height: windowHeight } = useWindowDimensions()
  const screenMinSide = Math.min(windowWidth, windowHeight)
  const wide = Platform.OS === 'web' && windowWidth >= WIDE_MIN_WIDTH
  useEffect(() => {
    if (Platform.OS === 'web') return
    void kitOrientation.unlock()
    return () => {
      if (screenMinSide < TABLET_MIN_SIDE) void kitOrientation.lockPortrait()
    }
  }, [screenMinSide])

  const reporter = useMemo(
    () =>
      createProgressReporter({
        itemId,
        now: Date.now,
        write: (sample) => {
          void writer.write(sample)
        },
      }),
    [itemId, writer],
  )
  // A TV took the title: this device stops its own picture and the remote takes the player's place.
  const cast = useCastSheet({
    replace: true,
    onStarted: () => {
      reporter.flush(latest.current.positionMs, latest.current.durationMs)
      setPaused(true)
    },
  })

  // Exit always writes where the person got to.
  useEffect(
    () => () => {
      reporter.flush(latest.current.positionMs, latest.current.durationMs)
      refresh()
    },
    [reporter, refresh],
  )

  // Leaving the foreground never runs the cleanup above: write the position now.
  useEffect(
    () =>
      bindBackgroundFlush({
        appState: AppState,
        document: Platform.OS === 'web' && typeof document !== 'undefined' ? document : null,
        flush: () => reporter.flush(latest.current.positionMs, latest.current.durationMs),
      }),
    [reporter],
  )

  // The controls fade while playing; any touch brings them back.
  useEffect(() => {
    if (!controls || paused || ended) return
    const timer = setTimeout(() => setControls(false), CONTROLS_HIDE_MS)
    return () => clearTimeout(timer)
  }, [controls, paused, ended, activity])

  // Any touch ends the streak of autoplayed episodes and keeps the controls up a while longer.
  const touched = useCallback((): void => {
    resetStreak()
    autoplayed.current = 0
    setActivity((n) => n + 1)
  }, [])

  const detail = item.data ?? null
  // A page on another origin than the hub plays from signed links: its <video> can send no credential.
  const viaLinks = playsViaLinks({
    platform: Platform.OS,
    serverUrl: urls.serverUrl,
    pageOrigin: pageOrigin(),
  })
  const links = usePlaybackLinks(itemId, viaLinks)
  const linkData = links.data ?? null
  // The refusal stands only when the link call itself failed or named no file.
  const supported = !viaLinks || !(links.isError || (links.isSuccess && linkData === null))
  const url = urls.resolve(viaLinks ? (linkData?.video ?? null) : (detail?.playPath ?? null))
  const nextEpisode = next.data ?? null
  const chapters = detail?.chapters ?? NO_CHAPTERS
  const intro = detail?.markers.intro ?? null
  const credits = detail?.markers.credits ?? null
  const externalSubtitles = detail?.externalSubtitles ?? NO_EXTERNAL
  const trickplay = useTrickplay(detail?.trickplay, urls)
  const externalSub = externalSubtitles.find((sub) => sub.id === externalId) ?? null

  // Another item starts with the subtitles of its own file.
  useEffect(() => {
    setExternalId(null)
    setDelayMs(0)
  }, [itemId])

  const goNext = useCallback(
    (auto: boolean): void => {
      if (nextEpisode === null) return
      reporter.flush(latest.current.positionMs, latest.current.durationMs)
      // Leaving in the credits counts as watched; the end of the file already marked it.
      if (!ended && isFinished(latest.current.positionMs, latest.current.durationMs))
        void writer.markWatched(itemId, true)
      if (auto) noteAutoplayHandoff()
      nav.replace(playPath(nextEpisode.id))
    },
    [nextEpisode, ended, itemId, reporter, nav, writer],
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

  const seekTo = useCallback((ms: number): void => {
    videoRef.current?.seek(ms / 1000)
    latest.current = { ...latest.current, positionMs: ms }
    setPositionMs(ms)
  }, [])

  const onLoad = useCallback(
    (data: OnLoadData): void => {
      const duration = Math.round(data.duration * 1000)
      setDurationMs(duration)
      latest.current = { ...latest.current, durationMs: duration }
      setAudioTracks(data.audioTracks.map(toPlayerTrack))
      setTextTracks(embeddedTracks(data.textTracks))
      const load = resolveLoadSeek(
        reloadAt.current,
        loadedFor.current === itemId,
        startAtMs ?? resumePositionMs(saved.data ?? null, duration),
      )
      if (load.consumeReload) reloadAt.current = null
      if (load.markLoaded) loadedFor.current = itemId
      if (load.seekMs !== null) seekTo(load.seekMs)
    },
    [itemId, saved.data, seekTo, startAtMs],
  )

  // Android reports the tracks after the load; the same preference rule applies to them.
  const onAudioTracks = useCallback(
    (data: OnAudioTracksData): void => setAudioTracks(data.audioTracks.map(toPlayerTrack)),
    [],
  )
  const onTextTracks = useCallback(
    (data: OnTextTracksData): void => setTextTracks(embeddedTracks(data.textTracks)),
    [],
  )

  // The preferred languages choose the tracks once the preferences are read and the file's tracks are known; a pick in the sheet wins.
  useEffect(() => {
    const choice = applyPreferences({
      picked: pickedTracks.current,
      hydrated: prefsHydrated,
      current: { audio, text },
      audioTracks,
      textTracks,
      preferredAudio,
      preferredSubtitle,
    })
    setAudio(choice.audio)
    setText(choice.text)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run on the inputs; the current choice is what it replaces
  }, [prefsHydrated, audioTracks, textTracks, preferredAudio, preferredSubtitle])

  const onProgress = useCallback(
    (data: OnProgressData): void => {
      const pos = Math.round(data.currentTime * 1000)
      latest.current = { ...latest.current, positionMs: pos }
      setPositionMs(pos)
      reporter.tick(pos, latest.current.durationMs)
    },
    [reporter],
  )

  const onEnd = useCallback((): void => {
    setEnded(true)
    setControls(true)
    reporter.flush(latest.current.durationMs, latest.current.durationMs)
    void writer.markWatched(itemId, true)
  }, [itemId, reporter, writer])

  // A clock sleep timer pauses the picture when it runs out (checked as the position moves).
  useEffect(() => {
    if (!sleepDue(sleep, Date.now())) return
    reporter.flush(latest.current.positionMs, latest.current.durationMs)
    setSleep(SLEEP_OFF)
    setPaused(true)
    setControls(true)
  }, [sleep, positionMs, reporter])

  // Inside the intro: nothing, the button, or one jump by itself (the device's setting).
  const introNow = introAction({
    mode: introSkip,
    positionMs,
    intro,
    autoSkipped: introAutoSkipped.current,
  })
  useEffect(() => {
    if (introNow !== 'skip' || intro === null) return
    introAutoSkipped.current = true
    seekTo(intro.endSec * 1000)
  }, [introNow, intro, seekTo])

  // "Skip credits" on a film: it is over, as if the file had ended.
  const finish = (): void => {
    haptics.tap()
    reporter.flush(latest.current.durationMs, latest.current.durationMs)
    void writer.markWatched(itemId, true)
    nav.back()
  }

  const togglePause = (): void => {
    haptics.tap()
    if (ended) {
      setEnded(false)
      endHandled.current = false
      seekTo(0)
      setPaused(false)
      return
    }
    if (!paused) reporter.flush(latest.current.positionMs, latest.current.durationMs)
    setPaused(!paused)
  }

  const pickAudio = (index: number): void => {
    pickedTracks.current = true
    setAudio(index)
  }

  const pickText = (index: number | null): void => {
    pickedTracks.current = true
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId: null, delayMs },
      latest.current.positionMs,
    )
    setExternalId(null)
    setText(index)
  }

  const pickExternal = (id: string): void => {
    pickedTracks.current = true
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId: id, delayMs },
      latest.current.positionMs,
    )
    setExternalId(id)
  }

  const changeDelay = (ms: number): void => {
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId, delayMs: ms },
      latest.current.positionMs,
    )
    setDelayMs(ms)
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
    touched()
    setControls(true)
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
        setSubtitleOpen(true)
        return
      case 'next':
        goNext(false)
        return
      case 'exit':
        if (keysOpen) setKeysOpen(false)
        else close()
        return
      case 'fullscreen':
        return
    }
  }
  const desktop = useDesktopPlayer({
    enabled: wide,
    context: {
      sheetOpen:
        cast.isOpen ||
        sheetOpen ||
        speedOpen ||
        subtitleOpen ||
        onlineOpen ||
        chaptersOpen ||
        sleepOpen,
      locked,
    },
    onAction: onKey,
    onPointer: () => {
      touched()
      setControls(true)
    },
  })

  const gestures = usePlayerGestures({
    enabled: !locked,
    // With a pointer the controls follow its moves, so a click is play / pause.
    onSingle: wide ? togglePause : () => setControls((c) => !c),
    onSeek: (direction) => {
      haptics.tap()
      seekTo(
        seekTarget(latest.current.positionMs, direction * SEEK_STEP_MS, latest.current.durationMs),
      )
    },
    onDouble: wide ? desktop.toggleFullscreen : undefined,
  })

  // The picture waits for the saved position so the file never starts at 0 first.
  const ready = url !== null && urls.settled && !saved.isPending
  // The source is frozen once playback starts: the origin election landing late must not restart the picture.
  const [playUrl, setPlayUrl] = useState<string | null>(null)
  useEffect(() => {
    if (playUrl === null && ready) setPlayUrl(url)
  }, [playUrl, ready, url])

  // The source the player is given: the file, plus the chosen external subtitle carrying its delay.
  const videoSource = useMemo(() => {
    if (playUrl === null) return null
    // A link carries its own proof: a plain src, no headers.
    const base = viaLinks ? { uri: playUrl } : authedSource(playUrl, urls.headersFor)
    if (externalSub === null) return base
    const subPath = viaLinks ? (linkData?.subtitles[externalSub.id] ?? null) : externalSub.path
    if (subPath === null) return base
    const subUrl = urls.resolve(externalSubtitlePath(subPath, delayMs))
    if (subUrl === null) return base
    return withExternalTrack(
      base,
      externalTextTrack(externalSub, subUrl),
      viaLinks ? undefined : urls.headersFor(subUrl),
    )
  }, [playUrl, urls, externalSub, delayMs, viaLinks, linkData])

  // Links about to expire are replaced before a playback starts on them.
  useEffect(() => {
    if (!viaLinks || playUrl !== null || linkData === null || links.isFetching) return
    if (linksNeedRemint(linkData.expiresAt, Date.now())) void links.refetch()
  }, [viaLinks, playUrl, linkData, links])

  const file = detail?.file ?? null
  const verdict = judgePlayability(file, Platform.OS)
  const openCast = (): void =>
    cast.open({
      itemId,
      title: detail?.title ?? '',
      positionMs: latest.current.positionMs,
    })
  const loadFailed =
    item.isError || (item.isSuccess && (detail === null || detail.playPath === null))
  if (loadFailed || failed || !supported || verdict.verdict === 'cannot') {
    const retry = (): void => {
      setFailed(false)
      void item.refetch()
      if (viaLinks) void links.refetch()
    }
    const copy = !supported
      ? { title: t('media.player.unsupported'), body: null, footnotes: [] }
      : cannotPlayCopy(t, {
          itemKind: detail?.kind ?? 'video',
          device: deviceKind(Platform.OS, Platform.OS === 'web' ? windowWidth : screenMinSide),
          verdict: loadFailed ? { verdict: 'plays' } : verdict,
          also: otherPlatformsThatPlay(file, Platform.OS),
        })
    return (
      <>
        <MediaCannotPlay
          top={insets.top}
          title={copy.title}
          body={copy.body}
          footnotes={copy.footnotes}
          primary={
            cast.offered && detail !== undefined && detail !== null
              ? {
                  label: t('media.cast.playOnATv'),
                  icon: 'cast',
                  testID: 'media-cannot-cast',
                  onPress: openCast,
                }
              : null
          }
          secondary={
            verdict.verdict === 'cannot' && supported && !loadFailed
              ? { label: t('media.common.close'), onPress: close }
              : { label: t('media.common.retry'), onPress: retry }
          }
          onClose={close}
        />
        {cast.sheet}
      </>
    )
  }

  const skipBy = (deltaMs: number): void => {
    haptics.tap()
    seekTo(seekTarget(latest.current.positionMs, deltaMs, latest.current.durationMs))
  }
  const sleepLeft = sleepMinutesLeft(sleep, Date.now())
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
    tracks: () => setSheetOpen(true),
    pip: enterPip,
    speed: () => setSpeedOpen(true),
    lock: () => {
      setControls(false)
      setLocked(true)
    },
    'subtitle-style': () => setSubtitleOpen(true),
    sleep: () => setSleepOpen(true),
    chapters: () => setChaptersOpen(true),
    next: () => goNext(false),
    keys: () => setKeysOpen((open) => !open),
    fullscreen: desktop.toggleFullscreen,
  }
  const rows = playerActionRows(actionState)
  const draw = (id: PlayerActionId) =>
    playerAction(id, t, actionState, { speed: speedLabel(speed), on: onAction })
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
  const subtitle =
    detail === null
      ? ''
      : detail.kind === 'episode'
        ? `${episodeCode(detail)} · ${detail.title}`
        : (detail.year?.toString() ?? '')
  return (
    <View style={[styles.page, { backgroundColor: colors.mediaBlack }]} onTouchStart={touched}>
      {ready && playUrl !== null ? (
        <Video
          ref={videoRef}
          source={
            videoSource ?? (viaLinks ? { uri: playUrl } : authedSource(playUrl, urls.headersFor))
          }
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          controls={false}
          paused={paused || ended}
          rate={speed}
          subtitleStyle={subtitleStyleFor(Platform.OS, subtitleSize)}
          selectedAudioTrack={audioSelection(audio)}
          selectedTextTrack={
            externalSub === null ? textSelection(text) : externalSelection(externalSub.id)
          }
          onAudioTracks={onAudioTracks}
          onTextTracks={onTextTracks}
          allowsExternalPlayback
          enterPictureInPictureOnLeave={pipOnLeave(Platform.OS, paused, ended)}
          {...(wide ? { volume: muted ? 0 : volume, muted } : {})}
          progressUpdateInterval={500}
          onLoad={onLoad}
          onProgress={onProgress}
          onEnd={onEnd}
          onError={(e: unknown) => {
            logger.warn('media', 'playback failed', {
              itemId,
              error: String(e),
            })
            reloadAt.current = null
            setFailed(true)
            // An expired link is the likeliest cause on a cross-origin page: mint a fresh one.
            if (viaLinks) void links.refetch()
            // A failed elected origin falls back to the connected hub at once.
            urls.reportOriginFailure()
            setPlayUrl(null)
          }}
        />
      ) : null}

      <View
        accessibilityLabel={t('media.player.toggleControls')}
        style={StyleSheet.absoluteFill}
        onLayout={gestures.onLayout}
        {...gestures.handlers}
      />
      <SeekHint hint={gestures.seekHint} />
      <VolumeHint level={gestures.volume} />

      {locked ? (
        <UnlockLayer top={insets.top + SPACING.md} onUnlock={() => setLocked(false)} />
      ) : null}

      {controls && !locked ? (
        <View
          style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.mediaBlack, 0.45) }]}
          pointerEvents="box-none"
        >
          <PlayerTopBar
            paddingTop={insets.top + SPACING.md}
            paddingHorizontal={Math.max(insets.left, SPACING.xl)}
            title={
              detail?.kind === 'episode'
                ? (parent.data?.title ?? detail.title)
                : (detail?.title ?? '')
            }
            subtitle={subtitle}
            resolution={resolutionLabel(file)}
            onClose={close}
            actions={topActions}
          />

          {wide ? <View style={styles.page} pointerEvents="none" /> : transport}

          <View
            style={{
              paddingBottom: insets.bottom + SPACING.md,
              paddingHorizontal: Math.max(insets.left, SPACING.xl),
            }}
          >
            <PlayerSeekBar
              positionMs={positionMs}
              durationMs={durationMs}
              onSeek={seekTo}
              chapters={chapters}
              trickplay={trickplay}
            />
            {wide ? (
              <PlayerActions
                actions={bottomActions}
                leading={
                  <>
                    {transport}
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
              />
            ) : (
              <PlayerActions actions={bottomActions} />
            )}
          </View>
        </View>
      ) : null}

      {nextEpisode !== null &&
      !locked &&
      nextCardVisible({
        positionMs,
        durationMs,
        ended,
        hasNext: true,
        dismissed: nextDismissed,
        credits,
      }) ? (
        <MediaNextCard
          label={`${episodeCode(nextEpisode)} · ${nextEpisode.title}`}
          thumb={urls.resolve(episodeThumbPath(nextEpisode, parent.data ?? null))}
          headersFor={urls.headersFor}
          seconds={autoplayNext ? countdownSeconds(positionMs, durationMs, credits) : null}
          bottom={insets.bottom + (controls ? 128 : SPACING.xl)}
          right={Math.max(insets.right, SPACING.xl)}
          onPlay={() => goNext(false)}
          onDismiss={() => setNextDismissed(true)}
        />
      ) : null}

      {intro !== null && !locked && introNow === 'button' ? (
        <MediaSkipIntro
          bottom={insets.bottom + (controls ? 128 : SPACING.xl)}
          right={Math.max(insets.right, SPACING.xl)}
          onSkip={() => seekTo(intro.endSec * 1000)}
        />
      ) : null}

      {!locked &&
      creditsSkipVisible({ positionMs, credits, hasNext: nextEpisode !== null, ended }) ? (
        <MediaSkipIntro
          label={t('media.player.skipCredits')}
          testID="media-skip-credits"
          bottom={insets.bottom + (controls ? 128 : SPACING.xl)}
          right={Math.max(insets.right, SPACING.xl)}
          onSkip={finish}
        />
      ) : null}

      {wide && keysOpen && !locked ? (
        <MediaKeysPanel
          top={insets.top + KEYS_PANEL_TOP}
          right={Math.max(insets.right, SPACING['3xl'])}
          hasNext={nextEpisode !== null}
          onClose={() => setKeysOpen(false)}
        />
      ) : null}

      {sheetOpen ? (
        <MediaTrackSheet
          audioTracks={audioTracks}
          textTracks={textTracks}
          audio={audio}
          text={text}
          externalActive={externalSub !== null}
          onAudio={pickAudio}
          onText={pickText}
          onClose={() => setSheetOpen(false)}
        />
      ) : null}
      {speedOpen ? (
        <MediaSpeedSheet speed={speed} onPick={setSpeed} onClose={() => setSpeedOpen(false)} />
      ) : null}
      {sleepOpen ? (
        <MediaSleepSheet
          choices={sleepChoices(nextEpisode !== null)}
          selected={sleepChoiceOf(sleep)}
          status={sleepLeft === null ? null : t('media.player.sleepLeft', { count: sleepLeft })}
          onPick={(choice) => setSleep(startSleep(choice, Date.now()))}
          onClose={() => setSleepOpen(false)}
        />
      ) : null}
      {subtitleOpen ? (
        <MediaSubtitleSheet
          textTracks={textTracks}
          externalSubtitles={externalSubtitles}
          text={text}
          externalId={externalSub?.id ?? null}
          delayMs={delayMs}
          sizeAvailable={subtitleStyleAvailable(Platform.OS)}
          size={subtitleSize}
          onText={pickText}
          onExternal={pickExternal}
          onDelay={changeDelay}
          onSize={setSubtitleSize}
          onSearchOnline={() => {
            setSubtitleOpen(false)
            setOnlineOpen(true)
          }}
          onClose={() => setSubtitleOpen(false)}
        />
      ) : null}
      {onlineOpen ? (
        <MediaOnlineSubtitleSheet
          itemId={itemId}
          language={searchLanguage(preferredSubtitle, language)}
          onPicked={(sub) => {
            pickExternal(sub.id)
            setOnlineOpen(false)
          }}
          onOpenSettings={() => {
            setOnlineOpen(false)
            nav.open(MEDIA_SETTINGS)
          }}
          onClose={() => setOnlineOpen(false)}
        />
      ) : null}
      {chaptersOpen ? (
        <MediaChaptersSheet
          chapters={chapters}
          current={chapterIndexAt(chapters, positionMs)}
          onPick={seekTo}
          onClose={() => setChaptersOpen(false)}
        />
      ) : null}
      {cast.sheet}
    </View>
  )
}

const NO_CHAPTERS: NonNullable<MediaItemDetail['chapters']> = []
const NO_EXTERNAL: NonNullable<MediaItemDetail['externalSubtitles']> = []

const styles = StyleSheet.create({
  page: { flex: 1 },
})
