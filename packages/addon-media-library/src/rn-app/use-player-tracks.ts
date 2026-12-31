/**
 * usePlayerTracks — the audio and subtitle choice of one playback: the tracks the file reported,
 * the pair shown (what was picked on the title's page, else the preferred languages, until the
 * person picks here), the external subtitle file and its delay. A change that reloads the source
 * notes where to be again once it has loaded.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { OnAudioTracksData, OnTextTracksData } from "react-native-video";
import { useMediaPrefsStore } from "./media-prefs-store.js";
import { reloadPositionFor } from "./media-player-reload.js";
import { embeddedTracks, toPlayerTrack } from "./media-player-tracks.js";
import {
  applyPreferences,
  audioPickToRemember,
  externalSubtitlePickToRemember,
  subtitlePickToRemember,
  type PlayerTrack,
} from "./media-tracks.js";
import {
  startPickOf,
  trackRef,
  updateStartPick,
  withStartPick,
} from "./media-start-tracks.js";
import { usePlaybackPrefs } from "./use-playback-prefs.js";
import { useSeriesLanguage } from "./use-series-language.js";

export interface PlayerTracksInput {
  readonly itemId: string;
  /** The series of the title: `undefined` while the title is not loaded, `null` for one outside any series. */
  readonly seriesId: string | null | undefined;
  /** Where the picture is now, read when a change reloads the source; `null` before the first load. */
  readonly positionMs: () => number | null;
  /**
   * The file's own sound tracks while the hub's stream plays: a stream carries one of them and no
   * text, so what the player reports is not the file. Keep the same list while nothing changes.
   */
  readonly fileSound?: readonly PlayerTrack[] | null;
}

/** A mutable cell: the position to return to after a reload, or `null`. */
export interface ReloadCell {
  current: number | null;
}

export interface PlayerTracks {
  readonly audioTracks: readonly PlayerTrack[];
  readonly textTracks: readonly PlayerTrack[];
  readonly audio: number | null;
  readonly text: number | null;
  /** The external subtitle file shown instead of an embedded track, and its delay. */
  readonly externalId: string | null;
  readonly delayMs: number;
  readonly reloadAt: ReloadCell;
  /** The preferences were read and the choice made from them. */
  readonly settled: boolean;
  readonly onAudioTracks: (data: OnAudioTracksData) => void;
  readonly onTextTracks: (data: OnTextTracksData) => void;
  readonly pickAudio: (index: number) => void;
  readonly pickText: (index: number | null) => void;
  /** `language`: what the subtitle file says it is in, or `null`. */
  readonly pickExternal: (id: string, language: string | null) => void;
  readonly changeDelay: (ms: number) => void;
}

const NO_TRACKS: readonly PlayerTrack[] = [];

/** The subtitle file picked on the title's page, which the first source already carries. */
function pickedFile(itemId: string): string | null {
  const subtitles = startPickOf(itemId)?.subtitles;
  return subtitles?.kind === "file" ? subtitles.id : null;
}

export function usePlayerTracks({
  itemId,
  seriesId,
  positionMs,
  fileSound = null,
}: PlayerTracksInput): PlayerTracks {
  const hydrated = useMediaPrefsStore((s) => s.hydrated);
  const prefs = usePlaybackPrefs().values;
  const preferredAudio = prefs.audioLanguage;
  const preferredSubtitle = prefs.subtitleLanguage;
  const series = useSeriesLanguage(seriesId);
  const seriesLanguage = series.language;
  // The choice waits for the device's values and for what the hub remembers of this series; playback does not.
  const ready = hydrated && series.settled;
  const [playerAudio, setAudioTracks] = useState<readonly PlayerTrack[]>([]);
  const [playerText, setTextTracks] = useState<readonly PlayerTrack[]>([]);
  const audioTracks = fileSound ?? playerAudio;
  const textTracks = fileSound === null ? playerText : NO_TRACKS;
  const [settled, setSettled] = useState(false);
  const [audio, setAudio] = useState<number | null>(null);
  const [text, setText] = useState<number | null>(null);
  const [externalId, setExternalId] = useState<string | null>(() =>
    pickedFile(itemId),
  );
  const [delayMs, setDelayMs] = useState(0);
  // A pick in the sheet wins over the preferred languages for the rest of this playback.
  const picked = useRef(false);
  // A change of the external subtitle reloads the source: where to be again once it has loaded.
  const reloadAt = useRef<number | null>(null);

  // Another item starts with its own subtitles: the file picked on its page, or none.
  useEffect(() => {
    setExternalId(pickedFile(itemId));
    setDelayMs(0);
  }, [itemId]);

  // Android reports the tracks after the load; the same preference rule applies to them.
  const onAudioTracks = useCallback(
    (data: OnAudioTracksData): void =>
      setAudioTracks(data.audioTracks.map(toPlayerTrack)),
    [],
  );
  const onTextTracks = useCallback(
    (data: OnTextTracksData): void =>
      setTextTracks(embeddedTracks(data.textTracks)),
    [],
  );

  // The series' own languages, else the preferred ones, choose the tracks once they are read and the file's tracks are known; a pick in the sheet wins.
  useEffect(() => {
    // An answer that lands with a pick would write back the choice it was rendered with.
    if (picked.current) return;
    const choice = applyPreferences({
      picked: false,
      hydrated: ready,
      ...(seriesLanguage !== undefined ? { series: seriesLanguage } : {}),
      current: { audio, text },
      audioTracks,
      textTracks,
      preferredAudio,
      preferredSubtitle,
    });
    // Until a pick here, the page's pick lies over the preferences.
    const start = withStartPick(
      choice,
      startPickOf(itemId),
      audioTracks,
      textTracks,
    );
    setAudio(start.audio);
    setText(start.text);
    if (ready) setSettled(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run on the inputs; the current choice is what it replaces
  }, [
    ready,
    seriesLanguage,
    audioTracks,
    textTracks,
    preferredAudio,
    preferredSubtitle,
  ]);

  // A pick inside a series is remembered for the whole series (the hub keeps it per person).
  const pickAudio = (index: number): void => {
    picked.current = true;
    setAudio(index);
    const pick = audioPickToRemember(audioTracks, index);
    if (pick !== null) series.remember(pick);
    const ref = trackRef(audioTracks, index);
    if (ref !== null) updateStartPick(itemId, { audio: ref });
  };
  const pickText = (index: number | null): void => {
    picked.current = true;
    const pick = subtitlePickToRemember(textTracks, index);
    if (pick !== null) series.remember(pick);
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId: null, delayMs },
      positionMs(),
    );
    setExternalId(null);
    setText(index);
    const ref = index === null ? null : trackRef(textTracks, index);
    if (index === null) updateStartPick(itemId, { subtitles: { kind: "off" } });
    else if (ref !== null)
      updateStartPick(itemId, { subtitles: { kind: "track", track: ref } });
  };
  // Subtitles picked from a file are subtitles chosen: without this a remembered "off" would hide them at the next episode.
  const pickExternal = (id: string, language: string | null): void => {
    picked.current = true;
    const pick = externalSubtitlePickToRemember(language);
    if (pick !== null) series.remember(pick);
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId: id, delayMs },
      positionMs(),
    );
    setExternalId(id);
    updateStartPick(itemId, { subtitles: { kind: "file", id } });
  };
  const changeDelay = (ms: number): void => {
    reloadAt.current = reloadPositionFor(
      { externalId, delayMs },
      { externalId, delayMs: ms },
      positionMs(),
    );
    setDelayMs(ms);
  };

  return {
    audioTracks,
    textTracks,
    audio,
    text,
    externalId,
    delayMs,
    reloadAt,
    settled,
    onAudioTracks,
    onTextTracks,
    pickAudio,
    pickText,
    pickExternal,
    changeDelay,
  };
}
