/**
 * use-player-face — what the player shows around the picture, decided in one place: what it says
 * about the title (its whole name, the details the library knows, the description), what its
 * buttons say is chosen now, whether the title has a queue (an episode has its series, a film the
 * other films of its collection), which buttons there are, and where the picture, the names and
 * the foot sit in the window.
 */
import { useKitLanguage } from '@dominevo/viewer-kit'
import type { MediaCollection } from '@dominevo/types'
import type { MediaItemDetail, MediaItemSummary } from './media-model.js'
import {
  playerActionRows,
  type PlayerActionId,
  type PlayerActionRows,
  type PlayerActionState,
} from './media-player-actions.js'
import {
  isUpright,
  nextValue,
  pictureBand,
  playerFacts,
  playerFoot,
  playerHeading,
  queuePlace,
  type PlayerHeading,
  type PlayerSize,
} from './media-player-facts.js'
import type { SurfaceBand } from './media-player-gestures.js'
import { resolutionLabel } from './media-playability.js'
import type { DesktopPlayer } from './use-desktop-player.js'
import { hasFilmQueue } from './media-player-queue.js'
import { seasonLabelKey } from './media-series.js'
import { sleepMinutesLeft, type SleepTimer } from './media-sleep-timer.js'
import { externalNames, type ExternalSubtitle } from './media-subtitles.js'
import type { SubtitleLook } from './media-subtitle-look.js'
import { speedLabel, trackLabels, trackWords, type PlayerTrack } from './media-tracks.js'
import { useMovieCollection } from './use-collections.js'
import { useEpisodes, useItemDetails, useMediaLanguage } from './use-media.js'
import { useMediaT } from './use-media-t.js'

export interface PlayerDockInput {
  readonly item: MediaItemDetail | null
  readonly next: MediaItemSummary | null
  readonly audioTracks: readonly PlayerTrack[]
  readonly textTracks: readonly PlayerTrack[]
  readonly audio: number | null
  readonly text: number | null
  readonly externalSub: ExternalSubtitle | null
  readonly speed: number
  readonly sleep: SleepTimer
  readonly look: SubtitleLook
}

export interface PlayerDock {
  readonly hasQueue: boolean
  /** The collection of a film that has a queue. */
  readonly collection: MediaCollection | null
  readonly values: Partial<Record<PlayerActionId, string>>
  /** The name of the details of what plays. */
  readonly details: string
  /** The look of the subtitles: the preset and the size. */
  readonly lookValue: string
}

function usePlayerDock(input: PlayerDockInput): PlayerDock {
  const { item, next, audio, text, externalSub, sleep } = input
  const t = useMediaT()
  const language = useKitLanguage().resolved
  const episode = item !== null && item.kind === 'episode' ? item : null
  const season = useEpisodes(episode?.seriesId ?? null, episode?.seasonNumber ?? null)
  const found = useMovieCollection(item?.id ?? '', item !== null && item.kind === 'movie').data
  const films = found?.kind === 'read' && hasFilmQueue(found.collection) ? found.collection : null

  const words = trackWords(t)
  const nameOf = (tracks: readonly PlayerTrack[], index: number | null): string | null => {
    const at = tracks.findIndex((track) => track.index === index)
    const only = index === null && tracks.length === 1 ? 0 : at
    return trackLabels(tracks, language, words)[only] ?? null
  }
  const subtitle =
    externalSub !== null
      ? (externalNames([externalSub], language, words)[0] ?? null)
      : text === null
        ? t('media.player.subtitlesOff')
        : nameOf(input.textTracks, text)

  const seasonNumber = episode?.seasonNumber ?? null
  const seasonName =
    seasonNumber === null ? null : t(seasonLabelKey(seasonNumber), { number: seasonNumber })
  const place = episode === null ? null : queuePlace(season.data, episode.id)
  const minutes = sleepMinutesLeft(sleep, Date.now())
  const detailsKind =
    item === null || item.kind === 'episode' ? 'episode' : item.kind === 'movie' ? 'movie' : 'video'
  return {
    // An episode's queue is the list of its season: without the season there is no list to open.
    hasQueue:
      (episode !== null && episode.seriesId !== null && seasonNumber !== null) || films !== null,
    collection: films,
    details: t(`media.player.details.${detailsKind}`),
    lookValue: `${t(`media.subtitles.preset.${input.look.preset}`)}, ${t('media.subtitles.percent', { value: input.look.size })}`,
    values: {
      tracks: [nameOf(input.audioTracks, audio), subtitle]
        .filter((one) => one !== null)
        .join(' · '),
      queue:
        films !== null
          ? films.name
          : seasonName === null
            ? ''
            : place === null
              ? seasonName
              : t('media.player.queuePlace', { season: seasonName, ...place }),
      next:
        next === null
          ? ''
          : nextValue(item, next, (n) => t('media.player.episodeNumber', { number: n })),
      speed: speedLabel(input.speed),
      sleep:
        minutes !== null
          ? t('media.player.sleepMinutes', { count: minutes })
          : t(sleep.kind === 'end' ? 'media.player.sleepEnd' : 'media.player.sleepOff'),
    },
  }
}

export interface PlayerTitle {
  readonly heading: PlayerHeading
  readonly facts: readonly string[]
  readonly overview: string | null
}

function usePlayerTitle(item: MediaItemDetail | null, seriesTitle: string | null): PlayerTitle {
  const language = useMediaLanguage()
  const details = useItemDetails(item?.id ?? null)
  return {
    heading: playerHeading(item, seriesTitle),
    facts:
      item === null
        ? []
        : playerFacts({
            kind: item.kind,
            durationMs: item.durationMs,
            year: item.year,
            publishedAt: item.publishedAt ?? null,
            resolution: resolutionLabel(item.file ?? null),
            details: details.data ?? null,
            language,
          }),
    overview: item?.overview ?? null,
  }
}

export interface PlayerFaceInput extends PlayerDockInput {
  readonly seriesTitle: string | null
  /** A computer: one bottom row, the keyboard, full screen. */
  readonly wide: boolean
  readonly hasChapters: boolean
  readonly desktop: DesktopPlayer
  /** This device can float the picture, when it is not a computer. */
  readonly touchPip: boolean
  readonly castOffered: boolean
  readonly keysOpen: boolean
  readonly window: PlayerSize
  /** The safe area at the foot, and where the top row ends. */
  readonly insetBottom: number
  readonly topRowEnd: number
  /** The file's picture, as probed; its size may not be known. */
  readonly videoStream: PictureStream | undefined
}

interface PictureStream {
  readonly width?: number | null | undefined
  readonly height?: number | null | undefined
}

export interface PlayerFace {
  readonly shown: PlayerTitle
  readonly dock: PlayerDock
  readonly state: PlayerActionState
  readonly rows: PlayerActionRows
  /** Where the picture is in an upright touch window; `null` where it covers the window. */
  readonly band: SurfaceBand | null
  /** The names under the picture of an upright window. */
  readonly texts: SurfaceBand | null
  /** How much of the foot the bar and its buttons take. */
  readonly foot: number
  /** The picture's own size, `null` while not known. */
  readonly video: PlayerSize | null
}

export function usePlayerFace(input: PlayerFaceInput): PlayerFace {
  const { wide, desktop, window } = input
  const shown = usePlayerTitle(input.item, input.seriesTitle)
  const dock = usePlayerDock(input)
  const state: PlayerActionState = {
    wide,
    hasChapters: input.hasChapters,
    hasNext: input.next !== null,
    hasQueue: dock.hasQueue,
    sleeping: input.sleep.kind !== 'off',
    pip: wide ? desktop.pipAvailable : input.touchPip,
    cast: input.castOffered,
    fullscreenAvailable: desktop.fullscreenAvailable,
    fullscreen: desktop.fullscreen,
    keysOpen: input.keysOpen,
  }
  const rows = playerActionRows(state)
  const { width, height } = input.videoStream ?? {}
  const video = width != null && height != null ? { width, height } : null
  const upright = !wide && isUpright(window)
  const band = upright ? pictureBand({ ...window, top: input.topRowEnd, video }) : null
  const foot = playerFoot({ buttons: rows.bottom.length, upright, insetBottom: input.insetBottom })
  return {
    shown,
    dock,
    state,
    rows,
    band,
    texts: band === null ? null : { top: band.bottom, bottom: window.height - foot },
    foot,
    video,
  }
}
