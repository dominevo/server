/**
 * usePlayerTracks — the audio and subtitle choice of one playback: the tracks the file reported,
 * the pair shown (what was picked on the title's page, else the preferred languages, until the
 * person picks here), the external subtitle file and its delay. A change that reloads the source
 * notes where to be again once it has loaded. On the hub's stream every subtitle, a file's too, is a
 * rendition the player lists: nothing is loaded beside it and nothing is delayed. A browser lists no
 * rendition, so there a file is loaded beside the stream as beside the film.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OnAudioTracksData, OnTextTracksData } from 'react-native-video'
import { useMediaPrefsStore } from './media-prefs-store.js'
import { reloadPositionFor } from './media-player-reload.js'
import { embeddedTracks, toPlayerTrack } from './media-player-tracks.js'
import { fileOfTrack, streamTextTracks, trackOfFile, type StreamSubtitle } from './media-stream.js'
import {
  applyPreferences,
  audioPickToRemember,
  externalSubtitlePickToRemember,
  subtitlePickToRemember,
  type PlayerTrack,
} from './media-tracks.js'
import {
  findTrack,
  startPickOf,
  trackRef,
  updateStartPick,
  withStartPick,
  type SubtitleStart,
} from './media-start-tracks.js'
import { usePlaybackPrefs } from './use-playback-prefs.js'
import { useMediaT } from './use-media-t.js'
import { useSeriesLanguage } from './use-series-language.js'

export interface PlayerTracksInput {
  readonly itemId: string
  /** The series of the title: `undefined` while the title is not loaded, `null` for one outside any series. */
  readonly seriesId: string | null | undefined
  /** Where the picture is now, read when a change reloads the source; `null` before the first load. */
  readonly positionMs: () => number | null
  /**
   * The file's own sound tracks while the hub's stream plays: a stream carries one of them, so what
   * the player reports is not the file. Keep the same list while nothing changes.
   */
  readonly fileSound?: readonly PlayerTrack[] | null
  /** The subtitle files are loaded beside the video even on a stream: in a browser. */
  readonly filesBeside?: boolean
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
  /** The name the player reports for the shown track: on a stream, its rendition's. */
  readonly reportedName: string | null
  /** The external subtitle file shown instead of an embedded track, and its delay. */
  readonly externalId: string | null
  readonly delayMs: number
  readonly reloadAt: ReloadCell
  /** The preferences were read and the choice made from them. */
  readonly settled: boolean
  readonly onAudioTracks: (data: OnAudioTracksData) => void
  readonly onTextTracks: (data: OnTextTracksData) => void
  readonly pickAudio: (index: number) => void
  readonly pickText: (index: number | null) => void
  /** `language`: what the subtitle file says it is in, or `null`. */
  readonly pickExternal: (id: string, language: string | null) => void
  /** The subtitle renditions of the stream that opened. */
  readonly setRenditions: (renditions: readonly StreamSubtitle[]) => void
  readonly changeDelay: (ms: number) => void
}

const NO_TRACKS: readonly PlayerTrack[] = []
const NO_RENDITIONS: readonly StreamSubtitle[] = []

/** The text tracks the player reported, and for which source: the file's are not the stream's. */
interface ReportedText {
  readonly onStream: boolean
  readonly tracks: readonly PlayerTrack[]
}

/** The subtitle file picked on the title's page, which the first source already carries. */
function pickedFile(itemId: string): string | null {
  const subtitles = startPickOf(itemId)?.subtitles
  return subtitles?.kind === 'file' ? subtitles.id : null
}

export function usePlayerTracks({
  itemId,
  seriesId,
  positionMs,
  fileSound = null,
  filesBeside = false,
}: PlayerTracksInput): PlayerTracks {
  const hydrated = useMediaPrefsStore((s) => s.hydrated)
  const prefs = usePlaybackPrefs().values
  const preferredAudio = prefs.audioLanguage
  const preferredSubtitle = prefs.subtitleLanguage
  const series = useSeriesLanguage(seriesId)
  const seriesLanguage = series.language
  // The choice waits for the device's values and for what the hub remembers of this series; playback does not.
  const ready = hydrated && series.settled
  const [playerAudio, setAudioTracks] = useState<readonly PlayerTrack[]>([])
  const [playerText, setTextTracks] = useState<ReportedText>({
    onStream: false,
    tracks: NO_TRACKS,
  })
  const [renditions, setRenditions] = useState<readonly StreamSubtitle[]>(NO_RENDITIONS)
  const audioTracks = fileSound ?? playerAudio
  const onStream = fileSound !== null
  /** A subtitle file is one of the stream's renditions: nothing is loaded beside the video. */
  const fileIsRendition = onStream && !filesBeside
  const streamed = useRef(onStream)
  streamed.current = onStream
  const reported = playerText.onStream === onStream ? playerText.tracks : NO_TRACKS
  const t = useMediaT()
  const forced = t('media.player.subtitleForced')
  const file = t('media.player.subtitleFile')
  const textTracks = useMemo(
    () => (onStream ? streamTextTracks(reported, renditions, { forced, file }) : reported),
    [onStream, reported, renditions, forced, file],
  )
  const [settled, setSettled] = useState(false)
  const [audio, setAudio] = useState<number | null>(null)
  const [text, setText] = useState<number | null>(null)
  const [externalId, setExternalId] = useState<string | null>(() => pickedFile(itemId))
  const [delayMs, setDelayMs] = useState(0)
  // A pick in the sheet wins over the preferred languages for the rest of this playback.
  const picked = useRef(false)
  // The subtitles picked in the sheet, to be found again when the list becomes a stream's.
  const pickedSubtitle = useRef<SubtitleStart | null>(null)
  // A change of the external subtitle reloads the source: where to be again once it has loaded.
  const reloadAt = useRef<number | null>(null)

  // Another item starts with its own subtitles: the file picked on its page, or none.
  useEffect(() => {
    setExternalId(pickedFile(itemId))
    setDelayMs(0)
    setRenditions(NO_RENDITIONS)
    pickedSubtitle.current = null
  }, [itemId])

  // Android reports the tracks after the load; the same preference rule applies to them.
  const onAudioTracks = useCallback(
    (data: OnAudioTracksData): void => setAudioTracks(data.audioTracks.map(toPlayerTrack)),
    [],
  )
  const onTextTracks = useCallback(
    (data: OnTextTracksData): void =>
      setTextTracks({ onStream: streamed.current, tracks: embeddedTracks(data.textTracks) }),
    [],
  )

  /** The number of a subtitle file's rendition, or `null`. */
  const renditionOf = (id: string): number | null => trackOfFile(reported, renditions, id)

  // The series' own languages, else the preferred ones, choose the tracks once they are read and the file's tracks are known; a pick in the sheet wins.
  useEffect(() => {
    // An answer that lands with a pick would write back the choice it was rendered with. A stream
    // numbers its subtitles itself: there the pick is looked for again.
    if (picked.current && !onStream) return
    const choice = applyPreferences({
      picked: false,
      hydrated: ready,
      ...(seriesLanguage !== undefined ? { series: seriesLanguage } : {}),
      current: { audio, text },
      audioTracks,
      textTracks,
      preferredAudio,
      preferredSubtitle,
    })
    // Until a pick here, the page's pick lies over the preferences.
    const start = withStartPick(choice, startPickOf(itemId), audioTracks, textTracks)
    // A file picked on the page is, on such a stream, one of its renditions.
    const startText =
      fileIsRendition && start.externalId !== null
        ? (renditionOf(start.externalId) ?? choice.text)
        : start.text
    if (picked.current) {
      const pick = pickedSubtitle.current
      // No subtitles picked here yet: a pick of sound is not one, the page's still holds.
      if (pick === null) setText(startText)
      else if (pick.kind === 'off') setText(null)
      else if (pick.kind === 'file') setText(renditionOf(pick.id))
      else setText(findTrack(textTracks, pick.track))
      return
    }
    setAudio(start.audio)
    setText(startText)
    if (ready) setSettled(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run on the inputs; the current choice is what it replaces
  }, [ready, seriesLanguage, audioTracks, textTracks, preferredAudio, preferredSubtitle])

  // A pick inside a series is remembered for the whole series (the hub keeps it per person).
  const pickAudio = (index: number): void => {
    picked.current = true
    setAudio(index)
    const pick = audioPickToRemember(audioTracks, index)
    if (pick !== null) series.remember(pick)
    const ref = trackRef(audioTracks, index)
    if (ref !== null) updateStartPick(itemId, { audio: ref })
  }
  const pickText = (index: number | null): void => {
    picked.current = true
    const pick = subtitlePickToRemember(textTracks, index)
    if (pick !== null) series.remember(pick)
    // A rendition of a stream is chosen in the player: the source stays.
    if (!fileIsRendition)
      reloadAt.current = reloadPositionFor(
        { externalId, delayMs },
        { externalId: null, delayMs },
        positionMs(),
      )
    setExternalId(null)
    setText(index)
    const ref = index === null ? null : trackRef(textTracks, index)
    const id = index === null || !onStream ? null : fileOfTrack(reported, renditions, index)
    if (index === null) pickedSubtitle.current = { kind: 'off' }
    else if (id !== null) pickedSubtitle.current = { kind: 'file', id }
    else if (ref !== null) pickedSubtitle.current = { kind: 'track', track: ref }
    if (index === null) updateStartPick(itemId, { subtitles: { kind: 'off' } })
    else if (ref !== null) updateStartPick(itemId, { subtitles: { kind: 'track', track: ref } })
  }
  // Subtitles picked from a file are subtitles chosen: without this a remembered "off" would hide them at the next episode.
  const pickExternal = (id: string, language: string | null): void => {
    picked.current = true
    const pick = externalSubtitlePickToRemember(language)
    if (pick !== null) series.remember(pick)
    pickedSubtitle.current = { kind: 'file', id }
    if (fileIsRendition) setText(renditionOf(id))
    else {
      reloadAt.current = reloadPositionFor(
        { externalId, delayMs },
        { externalId: id, delayMs },
        positionMs(),
      )
      setExternalId(id)
    }
    updateStartPick(itemId, { subtitles: { kind: 'file', id } })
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
    reportedName: reported.find((track) => track.index === text)?.title ?? null,
    externalId: fileIsRendition ? null : externalId,
    delayMs,
    reloadAt,
    settled,
    onAudioTracks,
    onTextTracks,
    pickAudio,
    pickText,
    pickExternal,
    setRenditions,
    changeDelay,
  }
}
