/**
 * MediaTrackSheet — "Audio & subtitles": the audio tracks, and the subtitles with an Off entry.
 * The player shows it with the file's own tracks and a pick applies at once; a title's page shows
 * it before the start, with the subtitle files beside the title too, and the player opens with the
 * pick. Either way it is this title only (the preferred languages live in the media settings).
 * In the player it also leads to the search for other subtitles and to their look.
 */
import React from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { externalNames, type ExternalSubtitle } from './media-subtitles.js'
import { trackLabels, trackWords, type PlayerTrack } from './media-tracks.js'
import { Icon, MenuRow, PickerSheet, useKitLanguage, useKitTheme } from '@dominevo/viewer-kit'
import { SheetCloseButton } from './components/SheetCloseButton.js'
import { useMediaT } from './use-media-t.js'

export interface MediaTrackSheetProps {
  readonly audioTracks: readonly PlayerTrack[]
  readonly textTracks: readonly PlayerTrack[]
  /** The playing audio track index; null is the system default. */
  readonly audio: number | null
  /** The shown subtitle track index; null is off. */
  readonly text: number | null
  /** An external subtitle file is showing: no embedded track, and not Off. */
  readonly externalActive?: boolean | undefined
  /** The subtitle files to list after the tracks, and the one that is on. */
  readonly externalSubtitles?: readonly ExternalSubtitle[]
  readonly externalId?: string | null
  readonly onExternal?: (id: string, language: string | null) => void
  /** The player's: look for other subtitles online (its own sheet). Absent before the start. */
  readonly onSearchOnline?: (() => void) | undefined
  /** The player's: the look of the subtitles, and what it is now. */
  readonly look?: TrackSheetLook | undefined
  readonly onAudio: (index: number) => void
  readonly onText: (index: number | null) => void
  readonly onClose: () => void
}

export interface TrackSheetLook {
  /** The preset and the size (`Classic, 100 %`). */
  readonly value: string
  readonly onOpen: () => void
}

export function MediaTrackSheet({
  audioTracks,
  textTracks,
  audio,
  text,
  externalActive = false,
  externalSubtitles = [],
  externalId = null,
  onExternal,
  onSearchOnline,
  look,
  onAudio,
  onText,
  onClose,
}: MediaTrackSheetProps): React.JSX.Element {
  const t = useMediaT()
  const language = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const words = trackWords(t)
  const audioNames = trackLabels(audioTracks, language, words)
  const textNames = trackLabels(textTracks, language, words)
  const fileNames = externalNames(externalSubtitles, language, words)
  const mark = (on: boolean): React.ReactNode =>
    on ? <Icon name="check" size={18} color={colors.primary} /> : null
  const chevron = <Icon name="chevron-right" size={18} color={colors.foregroundMuted} />
  const heading = (label: string): React.JSX.Element => (
    <Text style={[styles.heading, { color: colors.foregroundMuted }]}>{label}</Text>
  )
  return (
    <PickerSheet
      title={t('media.player.tracks')}
      testID="media-track-sheet"
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>
        {audioTracks.length > 0 ? (
          <View>
            {heading(t('media.player.audio'))}
            {audioTracks.map((track, at) => (
              <MenuRow
                key={`a${track.index}`}
                label={audioNames[at] ?? ''}
                selected={audio === track.index}
                trailing={mark(audio === track.index)}
                onPress={() => onAudio(track.index)}
              />
            ))}
          </View>
        ) : null}
        {textTracks.length + externalSubtitles.length > 0 || onSearchOnline !== undefined ? (
          <View>
            {heading(t('media.player.subtitles'))}
            <MenuRow
              label={t('media.player.subtitlesOff')}
              selected={text === null && !externalActive}
              trailing={mark(text === null && !externalActive)}
              onPress={() => onText(null)}
            />
            {textTracks.map((track, at) => (
              <MenuRow
                key={`t${track.index}`}
                label={textNames[at] ?? ''}
                selected={!externalActive && text === track.index}
                trailing={mark(!externalActive && text === track.index)}
                onPress={() => onText(track.index)}
              />
            ))}
            {externalSubtitles.map((file, at) => (
              <MenuRow
                key={`e${file.id}`}
                label={`${fileNames[at] ?? ''} · ${t('media.player.subtitleFile')}`}
                selected={externalId === file.id}
                trailing={mark(externalId === file.id)}
                onPress={() => onExternal?.(file.id, file.language)}
              />
            ))}
            {onSearchOnline === undefined ? null : (
              <MenuRow
                testID="media-track-search-online"
                label={t('media.player.searchMore')}
                icon="search"
                trailing={chevron}
                onPress={onSearchOnline}
              />
            )}
          </View>
        ) : null}
        {look === undefined ? null : (
          <View style={styles.apart}>
            <MenuRow
              testID="media-track-look"
              label={t('media.player.subtitleStyle')}
              icon="type"
              trailing={
                <View style={styles.trailing}>
                  <Text style={[styles.value, { color: colors.foregroundMuted }]}>
                    {look.value}
                  </Text>
                  {chevron}
                </View>
              }
              onPress={look.onOpen}
            />
          </View>
        )}
      </ScrollView>
    </PickerSheet>
  )
}

const styles = StyleSheet.create({
  list: { paddingBottom: SPACING.lg },
  apart: { paddingTop: SPACING.lg },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  value: { fontSize: TYPOGRAPHY.size.md },
  heading: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
})
