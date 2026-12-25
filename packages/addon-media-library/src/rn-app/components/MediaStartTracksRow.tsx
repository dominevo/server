/**
 * MediaStartTracksRow — "Audio & subtitles" on a title's page: what the player will open with, and
 * the sheet that changes it. Not drawn when there is nothing to choose.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, haptics, useKitLanguage, useKitTheme } from '@dominevo/viewer-kit'
import type { MediaItemDetail } from '@dominevo/types'
import { MediaTrackSheet } from '../MediaTrackSheet.js'
import { externalLabel } from '../media-subtitles.js'
import { trackLabel } from '../media-tracks.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'
import { useStartTracks } from '../use-start-tracks.js'

const GLYPH = 20
const CHEVRON = 16

export interface MediaStartTracksRowProps {
  readonly detail: MediaItemDetail | null
}

export function MediaStartTracksRow({
  detail,
}: MediaStartTracksRowProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const locale = useKitLanguage().resolved
  const [open, setOpen] = useState(false)
  const tracks = useStartTracks(detail)
  if (!tracks.offered) return null
  const { choice, audioTracks, textTracks, externalSubtitles } = tracks
  const numbered = (n: number): string => t('media.player.trackNumber', { number: n })
  const audio = audioTracks.find((track) => track.index === choice?.audio)
  const text = textTracks.find((track) => track.index === choice?.text)
  const external = externalSubtitles.find((file) => file.id === choice?.externalId)
  const subtitles =
    external !== undefined
      ? externalLabel(external, locale, numbered)
      : text !== undefined
        ? trackLabel(text, locale, numbered)
        : null
  const withAudio = audioTracks.length > 0
  const title = t(withAudio ? 'media.player.tracks' : 'media.player.subtitles')
  const subtitleLine =
    subtitles === null
      ? t(withAudio ? 'media.start.subtitlesOff' : 'media.player.subtitlesOff')
      : withAudio
        ? t('media.start.subtitlesOn', { name: subtitles })
        : subtitles
  const value = [
    ...(audio !== undefined ? [trackLabel(audio, locale, numbered)] : []),
    ...(textTracks.length + externalSubtitles.length > 0 ? [subtitleLine] : []),
  ].join(' · ')
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={choice === null ? title : `${title}, ${value}`}
        testID="media-start-tracks"
        style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
        onPress={() => {
          haptics.tap()
          setOpen(true)
        }}
      >
        <Icon name="captions" size={GLYPH} color={colors.foregroundMuted} />
        <View style={styles.texts}>
          <Text style={[styles.title, { color: colors.foreground }]}>{title}</Text>
          {/* not said until the preferences are read: it could name the wrong track */}
          {choice !== null ? (
            <Text style={[styles.value, { color: colors.foregroundMuted }]} numberOfLines={2}>
              {value}
            </Text>
          ) : null}
        </View>
        <Icon name="chevron-right" size={CHEVRON} color={colors.foregroundMuted} />
      </Pressable>
      {open ? (
        <MediaTrackSheet
          audioTracks={audioTracks}
          textTracks={textTracks}
          audio={choice?.audio ?? null}
          text={choice?.text ?? null}
          externalActive={external !== undefined}
          externalSubtitles={externalSubtitles}
          externalId={choice?.externalId ?? null}
          onAudio={tracks.pickAudio}
          onText={tracks.pickText}
          onExternal={tracks.pickExternal}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderRadius: RADIUS.lg,
  },
  texts: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  value: { fontSize: TYPOGRAPHY.size.sm },
})
