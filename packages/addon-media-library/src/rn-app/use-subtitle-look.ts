/**
 * use-subtitle-look — how the person's subtitles look: what the hub keeps for them (or this device
 * while it has not answered), with the value a finger is on drawn at once and saved when let go.
 */
import { useState } from 'react'
import {
  isCustomised,
  SUBTITLE_PRESETS,
  type SubtitleLook,
  type SubtitlePreset,
} from './media-subtitle-look.js'
import { usePlaybackPrefs, type PlaybackPrefsSource } from './use-playback-prefs.js'

export interface SubtitleLookHandle {
  /** What to draw: the saved look, with the value under the finger over it. */
  readonly look: SubtitleLook
  readonly customised: boolean
  readonly source: PlaybackPrefsSource
  readonly preview: (patch: Partial<SubtitleLook> | null) => void
  readonly change: (patch: Partial<SubtitleLook>) => void
  readonly pick: (preset: SubtitlePreset) => void
  /** Back to the ready look as it is. */
  readonly reset: () => void
}

export function useSubtitleLook(): SubtitleLookHandle {
  const prefs = usePlaybackPrefs()
  const saved = prefs.values.subtitleLook
  const [draft, setDraft] = useState<Partial<SubtitleLook> | null>(null)
  const save = (subtitleLook: SubtitleLook): void => {
    setDraft(null)
    prefs.set({ subtitleLook })
  }
  return {
    look: draft === null ? saved : { ...saved, ...draft },
    customised: isCustomised(saved),
    source: prefs.source,
    preview: setDraft,
    change: (patch) => save({ ...saved, ...patch }),
    pick: (preset) => save(SUBTITLE_PRESETS[preset]),
    reset: () => save(SUBTITLE_PRESETS[saved.preset]),
  }
}
