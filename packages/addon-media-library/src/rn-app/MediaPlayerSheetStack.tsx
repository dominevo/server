/**
 * MediaPlayerSheetStack — the sheets the player opens from its rows, one at a time: audio and
 * subtitle tracks, speed, the sleep timer, the subtitles ("Aa"), subtitles found online, chapters.
 * The player holds what is chosen; this only mounts the sheet that is open.
 */
import React from 'react'
import { MediaOnlineSubtitleSheet } from './MediaOnlineSubtitleSheet.js'
import {
  MediaChaptersSheet,
  MediaSleepSheet,
  MediaSpeedSheet,
  MediaSubtitleSheet,
} from './MediaPlayerSheets.js'
import { MediaTrackSheet } from './MediaTrackSheet.js'
import { chapterIndexAt, type PlayerChapter } from './media-chapters.js'
import {
  sleepChoiceOf,
  sleepChoices,
  sleepMinutesLeft,
  startSleep,
  type SleepTimer,
} from './media-sleep-timer.js'
import type { ExternalSubtitle } from './media-subtitles.js'
import type { PlayerTrack } from './media-tracks.js'
import type { SubtitleDrawing } from './components/MediaSubtitleShortStyle.js'
import type { SubtitleLookHandle } from './use-subtitle-look.js'
import { useMediaT } from './use-media-t.js'

export type PlayerSheetId = 'tracks' | 'speed' | 'subtitle' | 'online' | 'chapters' | 'sleep'

export interface MediaPlayerSheetStackProps {
  readonly open: PlayerSheetId | null
  /** Opens another sheet, or closes the open one (`null`). */
  readonly onOpen: (sheet: PlayerSheetId | null) => void
  readonly itemId: string
  readonly audioTracks: readonly PlayerTrack[]
  readonly textTracks: readonly PlayerTrack[]
  readonly audio: number | null
  readonly text: number | null
  readonly externalSubtitles: readonly ExternalSubtitle[]
  /** The external subtitle file shown, or `null` (an embedded track or none). */
  readonly externalSub: ExternalSubtitle | null
  readonly delayMs: number
  readonly onAudio: (index: number) => void
  readonly onText: (index: number | null) => void
  readonly onExternal: (id: string, language: string | null) => void
  readonly onDelay: (ms: number) => void
  readonly speed: number
  readonly onSpeed: (speed: number) => void
  readonly subtitleLook: SubtitleLookHandle
  readonly subtitleDrawing: SubtitleDrawing
  /** The width of the subtitle panel beside the picture; 0 where it is a sheet. */
  readonly panelWidth: number
  readonly onSubtitleSheetHeight: (height: number) => void
  /** The page with every option of the look. */
  readonly onSubtitleLook: () => void
  readonly sleep: SleepTimer
  readonly onSleep: (timer: SleepTimer) => void
  readonly hasNext: boolean
  readonly chapters: readonly PlayerChapter[]
  readonly positionMs: number
  readonly onSeek: (ms: number) => void
  /** The language online subtitles are looked for in. */
  readonly onlineLanguage: string
  readonly onOpenSettings: () => void
}

export function MediaPlayerSheetStack(props: MediaPlayerSheetStackProps): React.JSX.Element | null {
  const t = useMediaT()
  const { open, onOpen } = props
  const close = (): void => onOpen(null)
  switch (open) {
    case null:
      return null
    case 'tracks':
      return (
        <MediaTrackSheet
          audioTracks={props.audioTracks}
          textTracks={props.textTracks}
          audio={props.audio}
          text={props.text}
          externalActive={props.externalSub !== null}
          onAudio={props.onAudio}
          onText={props.onText}
          onClose={close}
        />
      )
    case 'speed':
      return <MediaSpeedSheet speed={props.speed} onPick={props.onSpeed} onClose={close} />
    case 'sleep': {
      const left = sleepMinutesLeft(props.sleep, Date.now())
      return (
        <MediaSleepSheet
          choices={sleepChoices(props.hasNext)}
          selected={sleepChoiceOf(props.sleep)}
          status={left === null ? null : t('media.player.sleepLeft', { count: left })}
          onPick={(choice) => props.onSleep(startSleep(choice, Date.now()))}
          onClose={close}
        />
      )
    }
    case 'subtitle':
      return (
        <MediaSubtitleSheet
          textTracks={props.textTracks}
          externalSubtitles={props.externalSubtitles}
          text={props.text}
          externalId={props.externalSub?.id ?? null}
          delayMs={props.delayMs}
          look={props.subtitleLook}
          drawing={props.subtitleDrawing}
          panelWidth={props.panelWidth}
          onHeight={props.onSubtitleSheetHeight}
          onMoreLook={props.onSubtitleLook}
          onText={props.onText}
          onExternal={props.onExternal}
          onDelay={props.onDelay}
          onSearchOnline={() => onOpen('online')}
          onClose={close}
        />
      )
    case 'online':
      return (
        <MediaOnlineSubtitleSheet
          itemId={props.itemId}
          language={props.onlineLanguage}
          onPicked={(sub, stay) => {
            props.onExternal(sub.id, sub.language ?? null)
            if (!stay) close()
          }}
          onOpenSettings={() => {
            close()
            props.onOpenSettings()
          }}
          onClose={close}
        />
      )
    case 'chapters':
      return (
        <MediaChaptersSheet
          chapters={props.chapters}
          current={chapterIndexAt(props.chapters, props.positionMs)}
          onPick={props.onSeek}
          onClose={close}
        />
      )
  }
}
