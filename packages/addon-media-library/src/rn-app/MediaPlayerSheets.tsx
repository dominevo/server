/**
 * MediaPlayerSheets — the pickers of the player's bottom row: the playback
 * speed (this playback only), the subtitles ("Aa": which track, the delay of an
 * external one, the stored size) and the chapter jump list. A pick applies at
 * once and closes the sheet; the delay steps keep it open.
 */
import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SUBTITLE_SIZES, type SubtitleSize } from "./media-prefs-store.js";
import {
  SPEED_OPTIONS,
  speedLabel,
  trackLabel,
  type PlayerTrack,
} from "./media-tracks.js";
import { chapterName, type PlayerChapter } from "./media-chapters.js";
import {
  externalLabel,
  formatSubtitleDelay,
  stepSubtitleDelay,
  type ExternalSubtitle,
} from "./media-subtitles.js";
import { SPACING, TABULAR, TYPOGRAPHY } from "./media-tokens.js";
import { formatClock } from "./media-progress.js";
import {
  Icon,
  MenuRow,
  PickerSheet,
  useKitLanguage,
  useKitTheme,
} from "@dominevo/viewer-kit";
import { SheetCloseButton } from "./components/SheetCloseButton.js";
import type { SleepChoice } from "./media-sleep-timer.js";
import { useMediaT } from "./use-media-t.js";

interface SheetFrameProps {
  readonly title: string;
  readonly testID: string;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}

function SheetFrame({
  title,
  testID,
  onClose,
  children,
}: SheetFrameProps): React.JSX.Element {
  return (
    <PickerSheet
      title={title}
      testID={testID}
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      {children}
    </PickerSheet>
  );
}

export interface MediaSleepSheetProps {
  readonly choices: readonly SleepChoice[];
  /** The row to mark; a running clock timer marks none and shows `status`. */
  readonly selected: SleepChoice | null;
  /** "Stops in 12 minutes" while a clock timer runs. */
  readonly status: string | null;
  readonly onPick: (choice: SleepChoice) => void;
  readonly onClose: () => void;
}

const SLEEP_LABEL_KEYS: Readonly<Record<SleepChoice, string>> = {
  off: "media.player.sleepOff",
  end: "media.player.sleepEnd",
  "30": "media.player.sleep30",
  "60": "media.player.sleep60",
};

/** The sleep timer: stop at the end of this episode, or in 30 / 60 minutes. For this playback only. */
export function MediaSleepSheet({
  choices,
  selected,
  status,
  onPick,
  onClose,
}: MediaSleepSheetProps): React.JSX.Element {
  const t = useMediaT();
  const { colors } = useKitTheme();
  return (
    <SheetFrame
      title={t("media.player.sleep")}
      testID="media-sleep-sheet"
      onClose={onClose}
    >
      {status === null ? null : (
        <Text style={[styles.note, { color: colors.foregroundMuted }]}>
          {status}
        </Text>
      )}
      {choices.map((choice) => (
        <MenuRow
          key={choice}
          label={t(SLEEP_LABEL_KEYS[choice])}
          selected={selected === choice}
          trailing={
            selected === choice ? (
              <Icon name="check" size={18} color={colors.primary} />
            ) : null
          }
          testID={`media-sleep-${choice}`}
          onPress={() => {
            onPick(choice);
            onClose();
          }}
        />
      ))}
    </SheetFrame>
  );
}

export interface MediaSpeedSheetProps {
  readonly speed: number;
  readonly onPick: (speed: number) => void;
  readonly onClose: () => void;
}

export function MediaSpeedSheet({
  speed,
  onPick,
  onClose,
}: MediaSpeedSheetProps): React.JSX.Element {
  const t = useMediaT();
  const { colors } = useKitTheme();
  return (
    <SheetFrame
      title={t("media.player.speed")}
      testID="media-speed-sheet"
      onClose={onClose}
    >
      {SPEED_OPTIONS.map((option) => (
        <MenuRow
          key={option}
          label={speedLabel(option)}
          selected={speed === option}
          trailing={
            speed === option ? (
              <Icon name="check" size={18} color={colors.primary} />
            ) : null
          }
          onPress={() => {
            onPick(option);
            onClose();
          }}
        />
      ))}
    </SheetFrame>
  );
}

export interface MediaSubtitleSheetProps {
  /** The embedded text tracks the player reported (the plugin's own external ones left out). */
  readonly textTracks: readonly PlayerTrack[];
  readonly externalSubtitles: readonly ExternalSubtitle[];
  /** The shown embedded track; null with none (or an external one). */
  readonly text: number | null;
  /** The shown external subtitle, if any. */
  readonly externalId: string | null;
  readonly delayMs: number;
  /** Whether the player styles subtitles here (Android only). */
  readonly sizeAvailable: boolean;
  readonly size: SubtitleSize;
  readonly onText: (index: number | null) => void;
  readonly onExternal: (id: string, language: string | null) => void;
  readonly onDelay: (ms: number) => void;
  readonly onSize: (size: SubtitleSize) => void;
  /** Open the online search (its own sheet); absent where what it finds could not be shown. */
  readonly onSearchOnline?: (() => void) | undefined;
  readonly onClose: () => void;
}

/** The "Aa" sheet: which subtitles show, the delay of an external one, and the size. */
export function MediaSubtitleSheet({
  textTracks,
  externalSubtitles,
  text,
  externalId,
  delayMs,
  sizeAvailable,
  size,
  onText,
  onExternal,
  onDelay,
  onSize,
  onSearchOnline,
  onClose,
}: MediaSubtitleSheetProps): React.JSX.Element {
  const t = useMediaT();
  const language = useKitLanguage().resolved;
  const { colors } = useKitTheme();
  const numbered = (n: number): string =>
    t("media.player.trackNumber", { number: n });
  const mark = (on: boolean): React.ReactNode =>
    on ? <Icon name="check" size={18} color={colors.primary} /> : null;
  const heading = (label: string): React.JSX.Element => (
    <Text style={[styles.heading, { color: colors.foregroundMuted }]}>
      {label}
    </Text>
  );
  const sizeLabels: Readonly<Record<SubtitleSize, string>> = {
    small: t("media.player.subtitleSizeSmall"),
    medium: t("media.player.subtitleSizeMedium"),
    large: t("media.player.subtitleSizeLarge"),
  };
  const off = text === null && externalId === null;
  return (
    <SheetFrame
      title={t("media.player.subtitles")}
      testID="media-subtitle-style-sheet"
      onClose={onClose}
    >
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>
        {textTracks.length + externalSubtitles.length > 0 ? (
          <View>
            {heading(t("media.player.subtitles"))}
            <MenuRow
              label={t("media.player.subtitlesOff")}
              selected={off}
              trailing={mark(off)}
              onPress={() => {
                onText(null);
                onClose();
              }}
            />
            {textTracks.map((track) => (
              <MenuRow
                key={`t${track.index}`}
                label={trackLabel(track, language, numbered)}
                selected={externalId === null && text === track.index}
                trailing={mark(externalId === null && text === track.index)}
                onPress={() => {
                  onText(track.index);
                  onClose();
                }}
              />
            ))}
            {externalSubtitles.map((sub) => (
              <MenuRow
                key={`e${sub.id}`}
                label={`${externalLabel(sub, language, numbered)} · ${t("media.player.subtitleFile")}`}
                selected={externalId === sub.id}
                trailing={mark(externalId === sub.id)}
                onPress={() => {
                  onExternal(sub.id, sub.language ?? null);
                  onClose();
                }}
              />
            ))}
          </View>
        ) : null}
        {onSearchOnline === undefined ? null : (
          <View>
            {textTracks.length + externalSubtitles.length === 0
              ? heading(t("media.player.subtitles"))
              : null}
            <MenuRow
              testID="media-subtitle-search-online"
              label={t("media.player.onlineSearch")}
              leading={
                <Icon name="search" size={18} color={colors.foregroundMuted} />
              }
              onPress={onSearchOnline}
            />
          </View>
        )}
        {externalSubtitles.length > 0 ? (
          <View>
            {heading(t("media.player.subtitleDelay"))}
            {externalId === null ? (
              <Text style={[styles.note, { color: colors.foregroundMuted }]}>
                {t("media.player.subtitleDelayExternalOnly")}
              </Text>
            ) : (
              <View style={styles.delayRow} testID="media-subtitle-delay">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("media.player.subtitleDelayEarlier")}
                  onPress={() => onDelay(stepSubtitleDelay(delayMs, -1))}
                  style={styles.hit}
                >
                  <Icon name="minus" size={22} color={colors.foreground} />
                </Pressable>
                <Text
                  style={[
                    styles.delayValue,
                    TABULAR,
                    { color: colors.foreground },
                  ]}
                >
                  {formatSubtitleDelay(delayMs)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("media.player.subtitleDelayLater")}
                  onPress={() => onDelay(stepSubtitleDelay(delayMs, 1))}
                  style={styles.hit}
                >
                  <Icon name="plus" size={22} color={colors.foreground} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("media.player.subtitleDelayReset")}
                  disabled={delayMs === 0}
                  onPress={() => onDelay(0)}
                  style={[styles.reset, delayMs === 0 ? styles.disabled : null]}
                >
                  <Text style={[styles.resetText, { color: colors.primary }]}>
                    {t("media.player.subtitleDelayReset")}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        ) : null}
        {sizeAvailable ? (
          <View>
            {heading(t("media.player.subtitleStyle"))}
            {SUBTITLE_SIZES.map((option) => (
              <MenuRow
                key={option}
                label={sizeLabels[option]}
                selected={size === option}
                trailing={mark(size === option)}
                onPress={() => {
                  onSize(option);
                  onClose();
                }}
              />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </SheetFrame>
  );
}

export interface MediaChaptersSheetProps {
  readonly chapters: readonly PlayerChapter[];
  /** The chapter playing now, `-1` for none. */
  readonly current: number;
  readonly onPick: (startMs: number) => void;
  readonly onClose: () => void;
}

/** The jump list: every chapter with its start time; a pick seeks there and closes. */
export function MediaChaptersSheet({
  chapters,
  current,
  onPick,
  onClose,
}: MediaChaptersSheetProps): React.JSX.Element {
  const t = useMediaT();
  const { colors } = useKitTheme();
  const numbered = (n: number): string =>
    t("media.player.chapterNumber", { number: n });
  return (
    <SheetFrame
      title={t("media.player.chapters")}
      testID="media-chapters-sheet"
      onClose={onClose}
    >
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>
        {chapters.map((chapter, index) => (
          <MenuRow
            key={`${chapter.startSec}-${index}`}
            label={
              chapterName(chapters, index, numbered) ?? numbered(index + 1)
            }
            selected={current === index}
            trailing={
              <Text
                style={[
                  styles.time,
                  TABULAR,
                  { color: colors.foregroundMuted },
                ]}
              >
                {formatClock(chapter.startSec * 1000)}
              </Text>
            }
            onPress={() => {
              onPick(Math.round(chapter.startSec * 1000));
              onClose();
            }}
          />
        ))}
      </ScrollView>
    </SheetFrame>
  );
}

const styles = StyleSheet.create({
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
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.xl,
    gap: SPACING.md,
  },
  hit: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  delayValue: {
    minWidth: 72,
    textAlign: "center",
    fontSize: TYPOGRAPHY.size.lg,
  },
  reset: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: SPACING.lg,
  },
  resetText: {
    fontSize: TYPOGRAPHY.size.md,
    fontWeight: TYPOGRAPHY.weight.medium,
  },
  disabled: { opacity: 0.4 },
  time: { fontSize: TYPOGRAPHY.size.sm },
});
