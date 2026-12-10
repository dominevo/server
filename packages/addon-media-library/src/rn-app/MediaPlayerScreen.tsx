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
import { MediaErrorState } from './MediaErrorState.js'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native'
import Video, {
  type OnAudioTracksData,
  type OnLoadData,
  type OnProgressData,
  type OnTextTracksData,
  type VideoRef,
} from 'react-native-video'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RADIUS, SPACING, TYPOGRAPHY, withAlpha } from './media-tokens.js'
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
import { PlayerActions, SeekHint, UnlockLayer, VolumeHint } from './MediaPlayerControls.js'
import { MediaChaptersSheet, MediaSpeedSheet, MediaSubtitleSheet } from './MediaPlayerSheets.js'
import { MediaOnlineSubtitleSheet } from './MediaOnlineSubtitleSheet.js'
import { searchLanguage } from './media-online-subtitles.js'
import { chapterIndexAt } from './media-chapters.js'
import {
  externalSelection,
  externalSubtitlePath,
  externalTextTrack,
  withExternalTrack,
  isExternalTrackTitle,
} from './media-subtitles.js'
import { useTrickplay } from './use-trickplay.js'
import {
  autoplayDue,
  countdownSeconds,
  introSkipVisible,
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
import {
  Icon,
  haptics,
  kitOrientation,
  logger,
  useConfirm,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'
import type { MediaItemDetail } from './media-model.js'
import { useMediaImmersive, useMediaNav } from './use-media-nav.js'

/** The controls fade after this long while playing. */
/** The shortest side from which a screen is a tablet, which keeps its free rotation after the player. */
const TABLET_MIN_SIDE = 768

export const CONTROLS_HIDE_MS = 3_500
const HIT = 44

export interface MediaPlayerScreenProps {
  readonly itemId: string
}

export function MediaPlayerScreen({ itemId }: MediaPlayerScreenProps): React.JSX.Element {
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
  }, [controls, paused, ended, positionMs])

  // Any touch ends the streak of autoplayed episodes.
  const touched = useCallback((): void => {
    resetStreak()
    autoplayed.current = 0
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
        resumePositionMs(saved.data ?? null, duration),
      )
      if (load.consumeReload) reloadAt.current = null
      if (load.markLoaded) loadedFor.current = itemId
      if (load.seekMs !== null) seekTo(load.seekMs)
    },
    [itemId, saved.data, seekTo],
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

  const gestures = usePlayerGestures({
    enabled: !locked,
    onSingle: () => setControls((c) => !c),
    onSeek: (direction) => {
      haptics.tap()
      seekTo(
        seekTarget(latest.current.positionMs, direction * SEEK_STEP_MS, latest.current.durationMs),
      )
    },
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

  if (
    item.isError ||
    (item.isSuccess && (detail === null || detail.playPath === null)) ||
    failed ||
    !supported
  ) {
    return (
      <View style={[styles.page, { backgroundColor: colors.mediaBlack }]}>
        <MediaErrorState
          title={t(supported ? 'media.player.failed' : 'media.player.unsupported')}
          onRetry={() => {
            setFailed(false)
            void item.refetch()
            if (viaLinks) void links.refetch()
          }}
        />
        <CloseButton top={insets.top} onPress={close} />
      </View>
    )
  }

  const height = detail?.file?.streams.find((s) => s.kind === 'video')?.height ?? null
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
            height={height}
            pip={pipAvailable(Platform.OS)}
            onClose={close}
            onTracks={() => setSheetOpen(true)}
            onPip={enterPip}
          />

          <View style={styles.centre} pointerEvents="box-none">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('media.player.back10')}
              style={styles.skip}
              onPress={() => {
                haptics.tap()
                seekTo(seekTarget(latest.current.positionMs, -SEEK_STEP_MS, durationMs))
              }}
            >
              <Icon name="rotate-ccw" size={28} color={colors.onPicture} />
              <Text style={[styles.skipText, { color: colors.onPicture }]}>10</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                paused || ended ? t('media.player.play') : t('media.player.pause')
              }
              style={[styles.playPause, { backgroundColor: withAlpha(colors.onPicture, 0.18) }]}
              onPress={togglePause}
            >
              {paused || ended ? (
                <Icon name="play" size={30} color={colors.onPicture} />
              ) : (
                <Icon name="pause" size={30} color={colors.onPicture} />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('media.player.forward10')}
              style={styles.skip}
              onPress={() => {
                haptics.tap()
                seekTo(seekTarget(latest.current.positionMs, SEEK_STEP_MS, durationMs))
              }}
            >
              <Icon name="rotate-cw" size={28} color={colors.onPicture} />
              <Text style={[styles.skipText, { color: colors.onPicture }]}>10</Text>
            </Pressable>
          </View>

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
            <PlayerActions
              speed={speed}
              onSpeed={() => setSpeedOpen(true)}
              onLock={() => {
                setControls(false)
                setLocked(true)
              }}
              onSubtitleStyle={() => setSubtitleOpen(true)}
              onChapters={chapters.length > 0 ? () => setChaptersOpen(true) : undefined}
              onNext={nextEpisode === null ? undefined : () => goNext(false)}
            />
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

      {intro !== null && !locked && introSkipVisible(positionMs, intro) ? (
        <MediaSkipIntro
          bottom={insets.bottom + (controls ? 128 : SPACING.xl)}
          right={Math.max(insets.right, SPACING.xl)}
          onSkip={() => seekTo(intro.endSec * 1000)}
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
    </View>
  )
}

const NO_CHAPTERS: NonNullable<MediaItemDetail['chapters']> = []
const NO_EXTERNAL: NonNullable<MediaItemDetail['externalSubtitles']> = []

/** The file's own text tracks: the one the plugin added for an external subtitle is not among them. */
function embeddedTracks(
  tracks: readonly {
    index: number
    title?: string
    language?: string
    selected?: boolean
  }[],
): readonly PlayerTrack[] {
  return tracks.filter((track) => !isExternalTrackTitle(track.title)).map(toPlayerTrack)
}

function toPlayerTrack(track: {
  index: number
  title?: string
  language?: string
  selected?: boolean
}): PlayerTrack {
  return {
    index: track.index,
    title: track.title,
    language: track.language,
    selected: track.selected,
  }
}

function CloseButton({
  top,
  onPress,
}: {
  readonly top: number
  readonly onPress: () => void
}): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('media.player.close')}
      onPress={onPress}
      style={[styles.close, { top: top + SPACING.md }]}
    >
      <Icon name="chevron-left" size={22} color={colors.onPicture} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  hit: {
    width: HIT,
    height: HIT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: {
    position: 'absolute',
    left: SPACING.lg,
    width: HIT,
    height: HIT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centre: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING['3xl'],
  },
  skip: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipText: {
    fontSize: 13,
    fontWeight: TYPOGRAPHY.weight.bold,
    position: 'absolute',
  },
  playPause: {
    width: 72,
    height: 72,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
