/**
 * MediaPlayerSheetStack — the sheets the player opens from its buttons, one at a time: audio and
 * subtitle tracks, the three dots, the queue, the details of what plays, speed, the sleep timer,
 * the look of the subtitles, subtitles found online, chapters. The player holds what is chosen;
 * this only mounts the sheet that is open. The quality of the picture gets its sheet here once the
 * hub can reduce one while it is watched.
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
import { MediaPlayerMoreSheet } from './MediaPlayerMoreSheet.js'
import { MediaPlayerDetails } from './MediaPlayerDetails.js'
import { MediaQueueSheet } from './MediaQueueSheet.js'
import type { PlayerAction } from './MediaPlayerControls.js'
import type { PlayingPlace } from './media-player-queue.js'
import type { MediaItemDetail } from './media-model.js'
import type { MediaCollection } from '@dominevo/types'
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

export type PlayerSheetId =
  | 'tracks'
  | 'more'
  | 'queue'
  | 'details'
  | 'speed'
  | 'subtitle'
  | 'online'
  | 'chapters'
  | 'sleep'

/** What the queue and the details are about: the title that plays, and where it is. */
export interface PlayerSheetTitle {
  readonly item: MediaItemDetail
  readonly series: MediaItemDetail | null
  /** The collection of a film that has a queue; `null` otherwise. */
  readonly collection: MediaCollection | null
  readonly place: PlayingPlace
  readonly onPlay: (itemId: string) => void
}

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
  /** The rows of the three dots. */
  readonly moreActions: readonly PlayerAction[]
  /** `null` while the title is not read: the queue and the details then have nothing to show. */
  readonly title: PlayerSheetTitle | null
  /** The look of the subtitles now, as the tracks sheet says it. */
  readonly lookValue: string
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
          externalSubtitles={props.externalSubtitles}
          externalId={props.externalSub?.id ?? null}
          onExternal={props.onExternal}
          onSearchOnline={() => onOpen('online')}
          look={{ value: props.lookValue, onOpen: () => onOpen('subtitle') }}
          onAudio={props.onAudio}
          onText={props.onText}
          onClose={close}
        />
      )
    case 'more':
      return <MediaPlayerMoreSheet actions={props.moreActions} onClose={close} />
    case 'queue':
      return props.title === null ? null : (
        <MediaQueueSheet
          item={props.title.item}
          series={props.title.series}
          collection={props.title.collection}
          place={props.title.place}
          onPlay={props.title.onPlay}
          onClose={close}
        />
      )
    case 'details':
      return props.title === null ? null : (
        <MediaPlayerDetails item={props.title.item} series={props.title.series} onClose={close} />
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
