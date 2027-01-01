/**
 * MediaPlayerSheets — the pickers of the player's bottom row: the playback
 * speed (this playback only), the subtitles ("Aa": their look, which track, the delay of an
 * external one) and the chapter jump list. A pick applies at
 * once and closes the sheet; the delay steps keep it open.
 */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import {
  SPEED_OPTIONS,
  speedLabel,
  trackLabels,
  trackWords,
  type PlayerTrack,
} from './media-tracks.js'
import { chapterName, type PlayerChapter } from './media-chapters.js'
import {
  externalNames,
  formatSubtitleDelay,
  stepSubtitleDelay,
  type ExternalSubtitle,
} from './media-subtitles.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from './media-tokens.js'
import { formatClock } from './media-progress.js'
import {
  Icon,
  MenuRow,
  PickerSheet,
  SheetHeader,
  SheetModal,
  useKitLanguage,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SheetCloseButton } from './components/SheetCloseButton.js'
import {
  MediaSubtitleShortStyle,
  type SubtitleDrawing,
} from './components/MediaSubtitleShortStyle.js'
import { MediaPlayerSidePanel } from './MediaPlayerSidePanel.js'
import type { SubtitleLookHandle } from './use-subtitle-look.js'
import type { SleepChoice } from './media-sleep-timer.js'
import { useMediaT } from './use-media-t.js'

interface SheetFrameProps {
  readonly title: string
  readonly testID: string
  readonly onClose: () => void
  readonly children: React.ReactNode
}

function SheetFrame({ title, testID, onClose, children }: SheetFrameProps): React.JSX.Element {
  return (
    <PickerSheet
      title={title}
      testID={testID}
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      {children}
    </PickerSheet>
  )
}

/** The subtitle choices: a panel beside the picture on a wide window, else a sheet at its foot. */
function SubtitleFrame({
  panelWidth,
  title,
  onClose,
  children,
}: {
  readonly panelWidth: number
  readonly title: string
  readonly onClose: () => void
  readonly children: React.ReactNode
}): React.JSX.Element {
  const testID = 'media-subtitle-style-sheet'
  return panelWidth > 0 ? (
    <MediaPlayerSidePanel width={panelWidth} title={title} testID={testID} onClose={onClose}>
      {children}
    </MediaPlayerSidePanel>
  ) : (
    <ClearSheet title={title} testID={testID} onClose={onClose}>
      {children}
    </ClearSheet>
  )
}

/** A sheet that does not dim the film: the subtitles' look is judged on it while it is chosen. */
function ClearSheet({ title, testID, onClose, children }: SheetFrameProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  return (
    <SheetModal
      visible
      onClose={onClose}
      scrimColor="transparent"
      backdropLabel={t('media.common.close')}
      dialogLabel={title}
      testID={testID}
      sheetStyle={[
        styles.clearSheet,
        { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.md },
      ]}
    >
      {/* the kit's header row takes its margins from the card */}
      <View style={styles.clearHeader}>
        <SheetHeader title={title} onClose={onClose} closeLabel={t('media.common.close')} />
      </View>
      {children}
    </SheetModal>
  )
}

export interface MediaSleepSheetProps {
  readonly choices: readonly SleepChoice[]
  /** The row to mark; a running clock timer marks none and shows `status`. */
  readonly selected: SleepChoice | null
  /** "Stops in 12 minutes" while a clock timer runs. */
  readonly status: string | null
  readonly onPick: (choice: SleepChoice) => void
  readonly onClose: () => void
}

const SLEEP_LABEL_KEYS: Readonly<Record<SleepChoice, string>> = {
  off: 'media.player.sleepOff',
  end: 'media.player.sleepEnd',
  '30': 'media.player.sleep30',
  '60': 'media.player.sleep60',
}

/** The sleep timer: stop at the end of this episode, or in 30 / 60 minutes. For this playback only. */
export function MediaSleepSheet({
  choices,
  selected,
  status,
  onPick,
  onClose,
}: MediaSleepSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <SheetFrame title={t('media.player.sleep')} testID="media-sleep-sheet" onClose={onClose}>
      {status === null ? null : (
        <Text style={[styles.note, { color: colors.foregroundMuted }]}>{status}</Text>
      )}
      {choices.map((choice) => (
        <MenuRow
          key={choice}
          label={t(SLEEP_LABEL_KEYS[choice])}
          selected={selected === choice}
          trailing={
            selected === choice ? <Icon name="check" size={18} color={colors.primary} /> : null
          }
          testID={`media-sleep-${choice}`}
          onPress={() => {
            onPick(choice)
            onClose()
          }}
        />
      ))}
    </SheetFrame>
  )
}

export interface MediaSpeedSheetProps {
  readonly speed: number
  readonly onPick: (speed: number) => void
  readonly onClose: () => void
}

export function MediaSpeedSheet({
  speed,
  onPick,
  onClose,
}: MediaSpeedSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <SheetFrame title={t('media.player.speed')} testID="media-speed-sheet" onClose={onClose}>
      {SPEED_OPTIONS.map((option) => (
        <MenuRow
          key={option}
          label={speedLabel(option)}
          selected={speed === option}
          trailing={
            speed === option ? <Icon name="check" size={18} color={colors.primary} /> : null
          }
          onPress={() => {
            onPick(option)
            onClose()
          }}
        />
      ))}
    </SheetFrame>
  )
}

export interface MediaSubtitleSheetProps {
  /** The embedded text tracks the player reported (the plugin's own external ones left out). */
  readonly textTracks: readonly PlayerTrack[]
  readonly externalSubtitles: readonly ExternalSubtitle[]
  /** The shown embedded track; null with none (or an external one). */
  readonly text: number | null
  /** The shown external subtitle, if any. */
  readonly externalId: string | null
  readonly delayMs: number
  readonly look: SubtitleLookHandle
  /** Who draws the chosen track. */
  readonly drawing: SubtitleDrawing
  /** The width of the panel beside the picture; 0 for a sheet at the foot. */
  readonly panelWidth: number
  /** How tall the sheet's content is: the subtitles stay above it. */
  readonly onHeight: (height: number) => void
  readonly onMoreLook: () => void
  readonly onText: (index: number | null) => void
  readonly onExternal: (id: string, language: string | null) => void
  readonly onDelay: (ms: number) => void
  /** Open the online search (its own sheet). */
  readonly onSearchOnline: () => void
  readonly onClose: () => void
}

/** What the sheet's header and margins add to its content's height. */
const SHEET_CHROME = 72
/** The sheet leaves the picture its share of an upright window. */
const SHEET_SHARE = 0.45

/** The "Aa" sheet: how the subtitles look, which show, and the delay of an external one. */
export function MediaSubtitleSheet({
  textTracks,
  externalSubtitles,
  text,
  externalId,
  delayMs,
  look,
  drawing,
  panelWidth,
  onHeight,
  onMoreLook,
  onText,
  onExternal,
  onDelay,
  onSearchOnline,
  onClose,
}: MediaSubtitleSheetProps): React.JSX.Element {
  const t = useMediaT()
  const language = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const words = trackWords(t)
  const textNames = trackLabels(textTracks, language, words)
  const fileNames = externalNames(externalSubtitles, language, words)
  const mark = (on: boolean): React.ReactNode =>
    on ? <Icon name="check" size={18} color={colors.primary} /> : null
  const heading = (label: string): React.JSX.Element => (
    <Text style={[styles.heading, { color: colors.foregroundMuted }]}>{label}</Text>
  )
  const { height: windowHeight } = useWindowDimensions()
  const off = text === null && externalId === null
  return (
    <SubtitleFrame panelWidth={panelWidth} title={t('media.player.subtitles')} onClose={onClose}>
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView
        style={panelWidth > 0 ? styles.fill : { maxHeight: windowHeight * SHEET_SHARE }}
        contentContainerStyle={styles.list}
        onLayout={(e) => onHeight(e.nativeEvent.layout.height + SHEET_CHROME)}
      >
        <MediaSubtitleShortStyle handle={look} drawing={drawing} onMore={onMoreLook} />
        {textTracks.length + externalSubtitles.length > 0 ? (
          <View>
            {heading(t('media.player.subtitles'))}
            <MenuRow
              label={t('media.player.subtitlesOff')}
              selected={off}
              trailing={mark(off)}
              onPress={() => {
                onText(null)
                onClose()
              }}
            />
            {textTracks.map((track, at) => (
              <MenuRow
                key={`t${track.index}`}
                label={textNames[at] ?? ''}
                selected={externalId === null && text === track.index}
                trailing={mark(externalId === null && text === track.index)}
                onPress={() => {
                  onText(track.index)
                  onClose()
                }}
              />
            ))}
            {externalSubtitles.map((sub, at) => (
              <MenuRow
                key={`e${sub.id}`}
                label={`${fileNames[at] ?? ''} · ${t('media.player.subtitleFile')}`}
                selected={externalId === sub.id}
                trailing={mark(externalId === sub.id)}
                onPress={() => {
                  onExternal(sub.id, sub.language ?? null)
                  onClose()
                }}
              />
            ))}
          </View>
        ) : null}
        <View>
          {textTracks.length + externalSubtitles.length === 0
            ? heading(t('media.player.subtitles'))
            : null}
          <MenuRow
            testID="media-subtitle-search-online"
            label={t('media.player.onlineSearch')}
            leading={<Icon name="search" size={18} color={colors.foregroundMuted} />}
            onPress={onSearchOnline}
          />
        </View>
        {externalSubtitles.length > 0 ? (
          <View>
            {heading(t('media.player.subtitleDelay'))}
            {externalId === null ? (
              <Text style={[styles.note, { color: colors.foregroundMuted }]}>
                {t('media.player.subtitleDelayExternalOnly')}
              </Text>
            ) : (
              <View style={styles.delayRow} testID="media-subtitle-delay">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('media.player.subtitleDelayEarlier')}
                  onPress={() => onDelay(stepSubtitleDelay(delayMs, -1))}
                  style={styles.hit}
                >
                  <Icon name="minus" size={22} color={colors.foreground} />
                </Pressable>
                <Text style={[styles.delayValue, TABULAR, { color: colors.foreground }]}>
                  {formatSubtitleDelay(delayMs)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('media.player.subtitleDelayLater')}
                  onPress={() => onDelay(stepSubtitleDelay(delayMs, 1))}
                  style={styles.hit}
                >
                  <Icon name="plus" size={22} color={colors.foreground} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('media.player.subtitleDelayReset')}
                  disabled={delayMs === 0}
                  onPress={() => onDelay(0)}
                  style={[styles.reset, delayMs === 0 ? styles.disabled : null]}
                >
                  <Text style={[styles.resetText, { color: colors.primary }]}>
                    {t('media.player.subtitleDelayReset')}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        ) : null}
      </ScrollView>
    </SubtitleFrame>
  )
}

export interface MediaChaptersSheetProps {
  readonly chapters: readonly PlayerChapter[]
  /** The chapter playing now, `-1` for none. */
  readonly current: number
  readonly onPick: (startMs: number) => void
  readonly onClose: () => void
}

/** The jump list: every chapter with its start time; a pick seeks there and closes. */
export function MediaChaptersSheet({
  chapters,
  current,
  onPick,
  onClose,
}: MediaChaptersSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const numbered = (n: number): string => t('media.player.chapterNumber', { number: n })
  return (
    <SheetFrame title={t('media.player.chapters')} testID="media-chapters-sheet" onClose={onClose}>
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>
        {chapters.map((chapter, index) => (
          <MenuRow
            key={`${chapter.startSec}-${index}`}
            label={chapterName(chapters, index, numbered) ?? numbered(index + 1)}
            selected={current === index}
            trailing={
              <Text style={[styles.time, TABULAR, { color: colors.foregroundMuted }]}>
                {formatClock(chapter.startSec * 1000)}
              </Text>
            }
            onPress={() => {
              onPick(Math.round(chapter.startSec * 1000))
              onClose()
            }}
          />
        ))}
      </ScrollView>
    </SheetFrame>
  )
}

const styles = StyleSheet.create({
  clearHeader: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.md,
  },
  clearSheet: { maxHeight: '92%', borderTopLeftRadius: RADIUS.xl, borderTopRightRadius: RADIUS.xl },
  fill: { flex: 1 },
  list: { paddingBottom: SPACING.lg },
  heading: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  note: {
    fontSize: TYPOGRAPHY.size.sm,
    paddingHorizontal: SPACING.xl,
    paddingBottom: SPACING.sm,
  },
  delayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.md,
  },
  hit: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  delayValue: {
    minWidth: 72,
    textAlign: 'center',
    fontSize: TYPOGRAPHY.size.lg,
  },
  reset: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  resetText: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  disabled: { opacity: 0.4 },
  time: { fontSize: TYPOGRAPHY.size.sm },
})
