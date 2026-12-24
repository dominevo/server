/**
 * usePlayerTracks — the audio and subtitle choice of one playback: the tracks the file reported,
 * the pair shown (the preferred languages until the person picks), the external subtitle file and
 * its delay. A change that reloads the source notes where to be again once it has loaded.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { OnAudioTracksData, OnTextTracksData } from 'react-native-video'
import { useMediaPrefsStore } from './media-prefs-store.js'
import { reloadPositionFor } from './media-player-reload.js'
import { embeddedTracks, toPlayerTrack } from './media-player-tracks.js'
import {
  applyPreferences,
  audioPickToRemember,
  externalSubtitlePickToRemember,
  subtitlePickToRemember,
  type PlayerTrack,
} from './media-tracks.js'
import { usePlaybackPrefs } from './use-playback-prefs.js'
import { useSeriesLanguage } from './use-series-language.js'

export interface PlayerTracksInput {
  readonly itemId: string
  /** The series of the title: `undefined` while the title is not loaded, `null` for one outside any series. */
  readonly seriesId: string | null | undefined
  /** Where the picture is now, read when a change reloads the source. */
  readonly positionMs: () => number
}

/** A mutable cell: the position to return to after a reload, or `null`. */
export interface ReloadCell {
  current: number | null
}

export interface PlayerTracks {
  readonly audioTracks: readonly PlayerTrack[]
  readonly textTracks: readonly PlayerTrack[]
  readonly audio: number | null
  readonly text: number | null
  /** The external subtitle file shown instead of an embedded track, and its delay. */
  readonly externalId: string | null
  readonly delayMs: number
  readonly reloadAt: ReloadCell
  readonly onAudioTracks: (data: OnAudioTracksData) => void
  readonly onTextTracks: (data: OnTextTracksData) => void
  readonly pickAudio: (index: number) => void
  readonly pickText: (index: number | null) => void
  /** `language`: what the subtitle file says it is in, or `null`. */
  readonly pickExternal: (id: string, language: string | null) => void
  readonly changeDelay: (ms: number) => void
}

export function usePlayerTracks({ itemId, seriesId, positionMs }: PlayerTracksInput): PlayerTracks {
  const hydrated = useMediaPrefsStore((s) => s.hydrated)
  const prefs = usePlaybackPrefs().values
  const preferredAudio = prefs.audioLanguage
  const preferredSubtitle = prefs.subtitleLanguage
  const series = useSeriesLanguage(seriesId)
  const seriesLanguage = series.language
  // The choice waits for the device's values and for what the hub remembers of this series; playback does not.
  const ready = hydrated && series.settled
  const [audioTracks, setAudioTracks] = useState<readonly PlayerTrack[]>([])
  const [textTracks, setTextTracks] = useState<readonly PlayerTrack[]>([])
  const [audio, setAudio] = useState<number | null>(null)
  const [text, setText] = useState<number | null>(null)
  const [externalId, setExternalId] = useState<string | null>(null)
  const [delayMs, setDelayMs] = useState(0)
  // A pick in the sheet wins over the preferred languages for the rest of this playback.
  const picked = useRef(false)
  // A change of the external subtitle reloads the source: where to be again once it has loaded.
  const reloadAt = useRef<number | null>(null)

  // Another item starts with the subtitles of its own file.
  useEffect(() => {
    setExternalId(null)
    setDelayMs(0)
  }, [itemId])

  // Android reports the tracks after the load; the same preference rule applies to them.
  const onAudioTracks = useCallback(
    (data: OnAudioTracksData): void => setAudioTracks(data.audioTracks.map(toPlayerTrack)),
    [],
  )
  const onTextTracks = useCallback(
    (data: OnTextTracksData): void => setTextTracks(embeddedTracks(data.textTracks)),
    [],
  )

  // The series' own languages, else the preferred ones, choose the tracks once they are read and the file's tracks are known; a pick in the sheet wins.
  useEffect(() => {
    const choice = applyPreferences({
      picked: picked.current,
      hydrated: ready,
      ...(seriesLanguage !== undefined ? { series: seriesLanguage } : {}),
      current: { audio, text },
      audioTracks,
      textTracks,
      preferredAudio,
      preferredSubtitle,
    })
    setAudio(choice.audio)
    setText(choice.text)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run on the inputs; the current choice is what it replaces
  }, [ready, seriesLanguage, audioTracks, textTracks, preferredAudio, preferredSubtitle])

  // A pick inside a series is remembered for the whole series (the hub keeps it per person).
  const pickAudio = (index: number): void => {
    picked.current = true
    setAudio(index)
    const pick = audioPickToRemember(audioTracks, index)
    if (pick !== null) series.remember(pick)
  }
  const pickText = (index: number | null): void => {
    picked.current = true
    const pick = subtitlePickToRemember(textTracks, index)
    if (pick !== null) series.remember(pick)
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId: null, delayMs },
      positionMs(),
    )
    setExternalId(null)
    setText(index)
  }
  // Subtitles picked from a file are subtitles chosen: without this a remembered "off" would hide them at the next episode.
  const pickExternal = (id: string, language: string | null): void => {
    picked.current = true
    const pick = externalSubtitlePickToRemember(language)
    if (pick !== null) series.remember(pick)
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId: id, delayMs },
      positionMs(),
    )
    setExternalId(id)
  }
  const changeDelay = (ms: number): void => {
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId, delayMs: ms },
      positionMs(),
    )
    setDelayMs(ms)
  }

  return {
    audioTracks,
    textTracks,
    audio,
    text,
    externalId,
    delayMs,
    reloadAt,
    onAudioTracks,
    onTextTracks,
    pickAudio,
    pickText,
    pickExternal,
    changeDelay,
  }
}
