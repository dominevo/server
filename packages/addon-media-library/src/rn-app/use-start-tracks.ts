/**
 * use-start-tracks — "Audio & subtitles" of a title's page: the tracks the scan stored, the ones
 * the player would open with (the same rule the player applies), and the picks that change it. In a
 * browser the picture's own player switches no track of the file, so only the subtitle files beside
 * the title are offered there.
 */
import { useMemo } from 'react'
import { Platform } from 'react-native'
import type { MediaItemDetail } from '@dominevo/types'
import { useMediaPrefsStore } from './media-prefs-store.js'
import {
  storedTracks,
  trackRef,
  useStartTracksStore,
  withStartPick,
  type StartChoice,
} from './media-start-tracks.js'
import {
  applyPreferences,
  audioPickToRemember,
  externalSubtitlePickToRemember,
  subtitlePickToRemember,
  type PlayerTrack,
} from './media-tracks.js'
import { usePlaybackPrefs } from './use-playback-prefs.js'
import { useSeriesLanguage } from './use-series-language.js'

const NO_TRACKS: readonly PlayerTrack[] = []

export interface StartTracks {
  /** There is something to choose for this file on this device. */
  readonly offered: boolean
  readonly audioTracks: readonly PlayerTrack[]
  readonly textTracks: readonly PlayerTrack[]
  readonly externalSubtitles: MediaItemDetail['externalSubtitles']
  /** What the player opens with; `null` while the preferences are not read yet. */
  readonly choice: StartChoice | null
  readonly pickAudio: (index: number) => void
  readonly pickText: (index: number | null) => void
  readonly pickExternal: (id: string, language: string | null) => void
}

const NO_FILES: MediaItemDetail['externalSubtitles'] = []

export function useStartTracks(detail: MediaItemDetail | null): StartTracks {
  const itemId = detail?.id ?? null
  const hydrated = useMediaPrefsStore((s) => s.hydrated)
  const prefs = usePlaybackPrefs().values
  const series = useSeriesLanguage(detail === null ? undefined : detail.seriesId)
  const picked = useStartTracksStore((s) => (itemId === null ? undefined : s.picks.get(itemId)))
  const setPick = useStartTracksStore((s) => s.pick)
  const browser = Platform.OS === 'web'
  const file = detail?.file ?? null
  const audioTracks = useMemo(
    () => (browser ? NO_TRACKS : storedTracks(file, 'audio')),
    [browser, file],
  )
  const textTracks = useMemo(
    () => (browser ? NO_TRACKS : storedTracks(file, 'subtitle')),
    [browser, file],
  )
  const externalSubtitles = detail?.externalSubtitles ?? NO_FILES
  const choice =
    hydrated && series.settled
      ? withStartPick(
          applyPreferences({
            picked: false,
            hydrated: true,
            current: { audio: null, text: null },
            ...(series.language !== undefined ? { series: series.language } : {}),
            audioTracks,
            textTracks,
            preferredAudio: prefs.audioLanguage,
            preferredSubtitle: prefs.subtitleLanguage,
          }),
          picked,
          audioTracks,
          textTracks,
        )
      : null
  return {
    offered:
      detail?.playable === true &&
      (audioTracks.length > 1 || textTracks.length + externalSubtitles.length > 0),
    audioTracks,
    textTracks,
    externalSubtitles,
    choice,
    // Inside a series a pick is remembered for the whole of it, as one in the player is.
    pickAudio: (index) => {
      const ref = trackRef(audioTracks, index)
      if (itemId === null || ref === null) return
      setPick(itemId, { audio: ref })
      const remember = audioPickToRemember(audioTracks, index)
      if (remember !== null) series.remember(remember)
    },
    pickText: (index) => {
      if (itemId === null) return
      const ref = index === null ? null : trackRef(textTracks, index)
      if (index !== null && ref === null) return
      setPick(itemId, {
        subtitles: ref === null ? { kind: 'off' } : { kind: 'track', track: ref },
      })
      const remember = subtitlePickToRemember(textTracks, index)
      if (remember !== null) series.remember(remember)
    },
    pickExternal: (id, language) => {
      if (itemId === null) return
      setPick(itemId, { subtitles: { kind: 'file', id } })
      const remember = externalSubtitlePickToRemember(language)
      if (remember !== null) series.remember(remember)
    },
  }
}
