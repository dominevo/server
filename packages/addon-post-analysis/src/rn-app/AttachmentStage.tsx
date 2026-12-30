/**
 * AttachmentStage — the files of a notification on its open card (planning#1600): a row of names when there is more
 * than one, and the chosen file over the card's full width. Only the shown file is asked of the hub. A clip and a
 * sound play on a tap, one at a time in the whole list (the list holds which); a GIF moves by itself, it has no
 * sound. The box has its size before anything loads.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import Video from 'react-native-video'
import {
  Icon,
  MediaViewer,
  SkeletonBox,
  useAuthHeaders,
  useHubUrl,
  useKitTheme,
  type ViewerMedia,
} from '@dominevo/viewer-kit'
import { fileThumbPath, type ActivityFile } from './artifact-files.js'
import {
  ATTACHMENT_ICONS,
  attachmentName,
  attachmentsOf,
  chosenAttachment,
  stageOf,
} from './inbox-attachments.js'
import type { InboxEntry } from './inbox-schemas.js'
import { controlHitSlop, CONTROL, ICON, RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useArtifactChecks } from './use-artifact-checks.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

const SOUND_HEIGHT = 72
const TAB_MIN_WIDTH = 84

export interface AttachmentStageProps {
  readonly entry: InboxEntry
  /** Names the file full screen. */
  readonly title: string
  /** The file the person picked on this card; absent until they do. */
  readonly picked: string | undefined
  readonly onPick: (id: string) => void
  /** This card holds the one player of the list. */
  readonly playing: boolean
  readonly onPlay: (playing: boolean) => void
  readonly selecting: boolean
  readonly onPress: () => void
  readonly onLongPress: () => void
}

export function AttachmentStage(props: AttachmentStageProps): React.JSX.Element | null {
  const { entry, title, picked, onPick, playing, onPlay, selecting, onPress, onLongPress } = props
  const { colors } = useKitTheme()
  const t = useNcT()
  const attachments = attachmentsOf(entry)
  const shown = chosenAttachment(attachments, picked)
  const { checks, retry } = useArtifactChecks(shown === null ? [] : [shown.id])
  const [failed, setFailed] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const media = useMedia()

  const latest = useRef({ playing, onPlay })
  latest.current = { playing, onPlay }
  // A card that leaves the list takes its player with it: coming back never starts it again.
  useEffect(
    () => () => {
      if (latest.current.playing) latest.current.onPlay(false)
    },
    [],
  )

  if (shown === null) return null
  const check = checks.get(shown.id)
  const file = check?.state === 'found' ? check.file : null
  const sound = stageOf(attachments) === 'sound'
  const label = attachmentName(shown, t)
  const problem =
    check?.state === 'absent'
      ? t('app.activity.gallery.reason.gone')
      : check?.state === 'failed'
        ? t('app.activity.gallery.reason.unverified')
        : failed === shown.id
          ? t('app.inbox.media.failed')
          : null
  const ask = check?.state === 'failed' ? retry : (): void => setFailed(null)

  return (
    <View>
      {attachments.length < 2 ? null : (
        // scroll-inset-ok: a horizontal strip of names, not a screen scroller
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ backgroundColor: colors.surfaceHover }}
          contentContainerStyle={styles.tabs}
        >
          {attachments.map((a) => {
            const active = a.id === shown.id
            const ink = active ? colors.primary : colors.foregroundMuted
            return (
              <Pressable
                key={a.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={attachmentName(a, t)}
                testID={`nc-stage-tab-${a.id}`}
                onPress={() => {
                  if (active) return
                  if (playing) onPlay(false)
                  setFailed(null)
                  onPick(a.id)
                }}
                style={[styles.tab, { borderBottomColor: active ? colors.primary : 'transparent' }]}
              >
                <Icon name={ATTACHMENT_ICONS[a.kind]} size={ICON.sm} color={ink} />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.tabText,
                    {
                      color: ink,
                      fontWeight: active ? TYPOGRAPHY.weight.bold : TYPOGRAPHY.weight.regular,
                    },
                  ]}
                >
                  {attachmentName(a, t)}
                </Text>
              </Pressable>
            )
          })}
        </ScrollView>
      )}
      <View
        style={[
          sound ? styles.sound : styles.picture,
          {
            backgroundColor:
              file === null || problem !== null ? colors.surfaceHover : stageInk(file, colors),
          },
        ]}
        testID="nc-stage"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onPress}
          onLongPress={onLongPress}
          style={styles.cover}
        />
        {problem !== null ? (
          <Problem text={problem} {...(check?.state === 'absent' ? {} : { onRetry: ask })} />
        ) : check?.state === 'making' ? (
          <Making />
        ) : file === null ? null : (
          <Shown
            key={shown.id}
            file={file}
            label={label}
            source={media}
            playing={playing}
            offerPlay={!selecting}
            onPlay={onPlay}
            onError={() => {
              if (playing) onPlay(false)
              setFailed(shown.id)
            }}
          />
        )}
        {file === null || problem !== null || selecting || file.mediaType === 'audio' ? null : (
          <RoundButton
            icon="maximize-2"
            label={t('app.inbox.media.full', { what: label })}
            testID="nc-stage-full"
            corner
            onPress={() => {
              if (playing) onPlay(false)
              setFull(true)
            }}
          />
        )}
      </View>
      {!full || file === null ? null : (
        <MediaViewer
          visible
          title={title}
          media={viewerMedia(file, media)}
          metaRows={[{ key: 'when', label, value: media.when(file.capturedAt) }]}
          accent={colors.primary}
          mediaId={file.id}
          fitStage
          zoomImage
          onMediaError={() => {
            setFull(false)
            setFailed(shown.id)
          }}
          closeLabel={t('app.close')}
          onClose={() => setFull(false)}
        />
      )}
    </View>
  )
}

interface MediaSource {
  readonly url: string
  readonly headers?: Record<string, string>
}
interface MediaReader {
  readonly read: (path: string) => MediaSource
  readonly when: (at: number) => string
}

function useMedia(): MediaReader {
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const language = useNcLanguage()
  return {
    read: (path) => {
      const url = hubUrl(path)
      const headers = authHeaders(url)
      return { url, ...(headers === undefined ? {} : { headers }) }
    },
    when: (at) => new Date(at).toLocaleString(language),
  }
}

/** The same object while the address and the credential are the same: a new one makes the image load again. */
function useStableSource(source: MediaSource): MediaSource {
  const { url, headers } = source
  const credential = JSON.stringify(headers)
  const held = useRef({ credential, source })
  if (held.current.source.url !== url || held.current.credential !== credential)
    held.current = { credential, source }
  return held.current.source
}

function viewerMedia(file: ActivityFile, media: MediaReader): ViewerMedia {
  return { kind: file.mediaType === 'video' ? 'video' : 'image', ...media.read(file.downloadPath) }
}

/** A still picture (or the poster of a clip) over the whole box. */
function Picture({
  source,
  moves,
  onError,
}: {
  readonly source: MediaSource
  readonly moves: boolean
  readonly onError?: () => void
}): React.JSX.Element {
  const { url, headers } = useStableSource(source)
  const image = useMemo(() => ({ uri: url, headers }), [url, headers])
  return (
    <View style={styles.cover} pointerEvents="none">
      <Image
        source={image}
        style={styles.cover}
        contentFit="contain"
        cachePolicy="memory-disk"
        autoplay={moves}
        {...(onError === undefined ? {} : { onError })}
      />
    </View>
  )
}

const stageInk = (file: ActivityFile, colors: { mediaBlack: string; surface: string }): string =>
  file.mediaType === 'audio' ? colors.surface : colors.mediaBlack

function Shown({
  file,
  label,
  source,
  playing,
  offerPlay,
  onPlay,
  onError,
}: {
  readonly file: ActivityFile
  readonly label: string
  readonly source: MediaReader
  readonly playing: boolean
  readonly offerPlay: boolean
  readonly onPlay: (playing: boolean) => void
  readonly onError: () => void
}): React.JSX.Element {
  const t = useNcT()
  if (file.mediaType === 'audio')
    return (
      <Sound
        source={source.read(file.downloadPath)}
        label={label}
        playing={playing}
        offerPlay={offerPlay}
        onPlay={onPlay}
        onError={onError}
      />
    )
  const video = file.mediaType === 'video'
  if (video && playing) {
    const { url, headers } = source.read(file.downloadPath)
    return (
      <Video
        source={{ uri: url, headers }}
        style={styles.cover}
        resizeMode="contain"
        controls
        paused={false}
        onEnd={() => onPlay(false)}
        onError={onError}
      />
    )
  }
  const path = fileThumbPath(file)
  const picture = path === null ? null : source.read(path)
  return (
    <>
      {picture === null ? null : (
        <Picture
          source={picture}
          moves={file.mediaType === 'gif'}
          // A clip whose poster is gone still plays.
          {...(video ? {} : { onError })}
        />
      )}
      {video && offerPlay ? (
        <View style={[styles.cover, styles.center]} pointerEvents="box-none">
          <RoundButton
            icon="play"
            label={t('app.inbox.media.play', { what: label })}
            testID="nc-stage-play"
            onPress={() => onPlay(true)}
          />
        </View>
      ) : null}
    </>
  )
}

/** A sound: play and pause, how far it is and how long it lasts. */
function Sound({
  source,
  label,
  playing,
  offerPlay,
  onPlay,
  onError,
}: {
  readonly source: MediaSource
  readonly label: string
  readonly playing: boolean
  readonly offerPlay: boolean
  readonly onPlay: (playing: boolean) => void
  readonly onError: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  const [paused, setPaused] = useState(false)
  const [at, setAt] = useState(0)
  const [length, setLength] = useState(0)
  const running = playing && !paused
  const done = length > 0 ? Math.min(1, at / length) : 0
  return (
    <View style={[styles.cover, styles.soundRow]} pointerEvents="box-none">
      {playing ? (
        <Video
          source={{ uri: source.url, headers: source.headers }}
          style={styles.unseen}
          paused={paused}
          onLoad={(e) => setLength(e.duration)}
          onProgress={(e) => setAt(e.currentTime)}
          onEnd={() => {
            setAt(0)
            setPaused(false)
            onPlay(false)
          }}
          onError={onError}
        />
      ) : null}
      {offerPlay ? (
        <RoundButton
          icon={running ? 'pause' : 'play'}
          label={t(running ? 'app.inbox.media.pause' : 'app.inbox.media.play', { what: label })}
          testID="nc-stage-play"
          onPress={() => {
            if (playing) setPaused(!paused)
            else {
              setAt(0)
              setPaused(false)
              onPlay(true)
            }
          }}
        />
      ) : (
        <Icon name="volume-2" size={ICON.lg} color={colors.foregroundMuted} />
      )}
      <View style={[styles.track, { backgroundColor: colors.border }]}>
        <View
          style={[
            styles.fill,
            { backgroundColor: colors.primary, width: `${playing ? done * 100 : 0}%` },
          ]}
        />
      </View>
      {playing && length > 0 ? (
        <Text style={[styles.clock, { color: colors.foregroundMuted }]}>
          {clock(at)} / {clock(length)}
        </Text>
      ) : null}
    </View>
  )
}

/** `m:ss`. */
function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function RoundButton({
  icon,
  label,
  testID,
  corner = false,
  onPress,
}: {
  readonly icon: string
  readonly label: string
  readonly testID: string
  /** In the bottom left corner of the picture; otherwise where the parent puts it. */
  readonly corner?: boolean
  readonly onPress: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const size = corner ? CONTROL.md : CONTROL.lg
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      hitSlop={controlHitSlop(size)}
      style={[
        styles.round,
        { width: size, height: size, backgroundColor: colors.scrim },
        corner ? styles.corner : null,
      ]}
    >
      <Icon name={icon} size={corner ? ICON.md : ICON.lg} color={colors.onMedia} />
    </Pressable>
  )
}

/** The hub is still making the file: the box loads, and says why it takes a moment (planning#1754). */
function Making(): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  return (
    <View style={[styles.cover, styles.center]} pointerEvents="none" testID="nc-stage-making">
      <SkeletonBox />
      <Text style={[styles.problem, { color: colors.foregroundMuted }]}>
        {t('app.activity.gallery.reason.making')}
      </Text>
    </View>
  )
}

function Problem({
  text,
  onRetry,
}: {
  readonly text: string
  readonly onRetry?: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  return (
    <View style={[styles.cover, styles.center]} pointerEvents="box-none">
      <Icon name="file-x" size={ICON.lg} color={colors.foregroundMuted} />
      <Text style={[styles.problem, { color: colors.foregroundMuted }]}>{text}</Text>
      {onRetry === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          hitSlop={SPACING.lg}
          testID="nc-stage-retry"
        >
          <Text style={[styles.problem, { color: colors.primary }]}>{t('app.retry')}</Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  tabs: { flexGrow: 1 },
  tab: {
    flexGrow: 1,
    minWidth: TAB_MIN_WIDTH,
    minHeight: CONTROL.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    borderBottomWidth: 2,
  },
  tabText: { fontSize: TYPOGRAPHY.size.sm },
  picture: { width: '100%', aspectRatio: 16 / 9, overflow: 'hidden' },
  sound: { width: '100%', height: SOUND_HEIGHT, overflow: 'hidden' },
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  center: { alignItems: 'center', justifyContent: 'center', gap: SPACING.md },
  round: { alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS.pill },
  corner: { position: 'absolute', left: SPACING.lg, bottom: SPACING.lg },
  problem: { fontSize: TYPOGRAPHY.size.sm, textAlign: 'center' },
  soundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingHorizontal: SPACING.lg,
  },
  track: { flex: 1, height: 4, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: 4, borderRadius: RADIUS.pill },
  unseen: { position: 'absolute', width: 1, height: 1 },
  clock: { fontSize: TYPOGRAPHY.size.sm, fontVariant: ['tabular-nums'] },
})
