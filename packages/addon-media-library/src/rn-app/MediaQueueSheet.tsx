/**
 * MediaQueueSheet — what comes around the title that plays: for an episode the seasons of its
 * series and the episodes of the chosen one, for a film the films of its collection the library
 * holds. It opens on what plays; a touch plays another.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react'
import {
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type ScrollViewHandle,
} from 'react-native'
import { PickerSheet } from '@dominevo/viewer-kit'
import type { MediaCollection } from '@dominevo/types'
import { seasonChoices } from './media-absent.js'
import type { MediaItemDetail, MediaItemSummary } from './media-model.js'
import {
  filmRow,
  queueFilms,
  queueOffset,
  queuePlaceStep,
  QUEUE_ROW,
  withPlayingPlace,
  type PlayingPlace,
} from './media-player-queue.js'
import { LONG_SHEET_SHARE, SPACING } from './media-tokens.js'
import { episodeThumbPath } from './media-watched.js'
import { CatalogueNotice } from './components/MediaCatalogueParts.js'
import { EpisodeRow, EpisodeRowsSkeleton } from './components/MediaEpisodeRow.js'
import { MediaSeasonPicker } from './components/MediaSeasonPicker.js'
import { SheetCloseButton } from './components/SheetCloseButton.js'
import { useLatest } from './use-latest.js'
import { useEpisodes, useMediaUrls, useSeasons } from './use-media.js'
import { useMediaT } from './use-media-t.js'

/** What the sheet's header and the season tabs take of its height. */
const SHEET_CHROME = 140

export interface MediaQueueSheetProps {
  readonly item: MediaItemDetail
  /** The series of an episode; `null` for a film, or while it is not read. */
  readonly series: MediaItemDetail | null
  /** The collection of a film; `null` for an episode. */
  readonly collection: MediaCollection | null
  readonly place: PlayingPlace
  /** Plays another title of the queue; the one that plays is not asked for again. */
  readonly onPlay: (itemId: string) => void
  readonly onClose: () => void
}

export function MediaQueueSheet(props: MediaQueueSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { height } = useWindowDimensions()
  const { item, collection, onClose } = props
  // The picture reports its place twice a second; the list is drawn again when the row changes.
  const { positionMs, durationMs } = queuePlaceStep(props.place)
  const place = useMemo(() => ({ positionMs, durationMs }), [positionMs, durationMs])
  return (
    <PickerSheet
      title={t('media.player.queue')}
      {...(collection === null ? {} : { subtitle: collection.name })}
      testID="media-queue-sheet"
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      <View style={{ maxHeight: Math.max(0, height * LONG_SHEET_SHARE - SHEET_CHROME) }}>
        {collection !== null ? (
          <Films {...props} place={place} collection={collection} />
        ) : item.seriesId !== null && item.seasonNumber !== null ? (
          <Episodes
            {...props}
            place={place}
            seriesId={item.seriesId}
            playingSeason={item.seasonNumber}
          />
        ) : null}
      </View>
    </PickerSheet>
  )
}

interface RowsProps {
  readonly rows: readonly MediaItemSummary[]
  readonly playingId: string
  readonly place: PlayingPlace
  readonly thumb: (row: MediaItemSummary) => string | null
  readonly date?: (row: MediaItemSummary) => string | null
  /** The list opens on the row that plays. */
  readonly land: boolean
  readonly onPick: (row: MediaItemSummary) => void
}

/** Drawn again only when what it lists changes: the callbacks it is given keep their identity. */
const Rows = React.memo(function Rows({
  rows,
  playingId,
  place,
  thumb,
  date,
  land,
  onPick,
}: RowsProps): React.JSX.Element {
  const urls = useMediaUrls()
  const scroller = useRef<ScrollViewHandle | null>(null)
  const landed = useRef(false)
  const index = rows.findIndex((row) => row.id === playingId)
  return (
    // scroll-inset-ok: the body of a sheet, bounded by the sheet
    <ScrollView ref={scroller} contentContainerStyle={styles.list}>
      {/* once the rows are laid out, the list opens on the one that plays */}
      <View
        onLayout={() => {
          if (landed.current || !land || index < 0) return
          landed.current = true
          scroller.current?.scrollTo({ y: queueOffset(index, QUEUE_ROW.height), animated: false })
        }}
      >
        {rows.map((row) => (
          <EpisodeRow
            key={row.id}
            episode={row.id === playingId ? withPlayingPlace(row, place) : row}
            thumb={urls.resolve(thumb(row))}
            headersFor={urls.headersFor}
            date={date?.(row) ?? null}
            size={QUEUE_ROW}
            playing={row.id === playingId}
            plot={false}
            numbered
            onPlay={onPick}
          />
        ))}
      </View>
    </ScrollView>
  )
})

interface EpisodesProps extends MediaQueueSheetProps {
  readonly seriesId: string
  readonly playingSeason: number
}

function Episodes({
  item,
  series,
  seriesId,
  playingSeason,
  place,
  onPlay,
  onClose,
}: EpisodesProps): React.JSX.Element {
  const t = useMediaT()
  const seasons = useSeasons(seriesId)
  const [season, setSeason] = useState(playingSeason)
  const episodes = useEpisodes(seriesId, season)
  const choices = useMemo(() => seasonChoices(seasons.data ?? [], null), [seasons.data])
  const thumb = useCallback((row: MediaItemSummary) => episodeThumbPath(row, series), [series])
  const pick = useLatest((row: MediaItemSummary): void =>
    row.id === item.id ? onClose() : onPlay(row.id),
  )
  return (
    <>
      {choices.length < 2 ? null : (
        <View style={styles.seasons}>
          <MediaSeasonPicker
            seasons={choices}
            selected={season}
            computer
            strip
            seriesPoster={null}
            onChoose={setSeason}
          />
        </View>
      )}
      {episodes.data !== undefined ? (
        <Rows
          key={season}
          rows={episodes.data}
          playingId={item.id}
          place={place}
          thumb={thumb}
          land={season === playingSeason}
          onPick={pick}
        />
      ) : episodes.isError ? (
        <CatalogueNotice
          testID="media-queue-failed"
          text={t('media.player.queueFailed')}
          busy={episodes.isFetching}
          onRetry={() => void episodes.refetch()}
        />
      ) : (
        <EpisodeRowsSkeleton size={QUEUE_ROW} />
      )}
    </>
  )
}

interface FilmsProps extends MediaQueueSheetProps {
  readonly collection: MediaCollection
}

function Films({ item, collection, place, onPlay, onClose }: FilmsProps): React.JSX.Element {
  const rows = useMemo(() => queueFilms(collection).map(filmRow), [collection])
  const pick = useLatest((row: MediaItemSummary): void =>
    row.id === item.id ? onClose() : onPlay(row.id),
  )
  return (
    <Rows
      rows={rows}
      playingId={item.id}
      place={place}
      thumb={filmPoster}
      date={filmYear}
      land
      onPick={pick}
    />
  )
}

const filmPoster = (row: MediaItemSummary): string | null => row.posterPath ?? null
const filmYear = (row: MediaItemSummary): string | null =>
  row.year === null || row.year === undefined ? null : String(row.year)

const styles = StyleSheet.create({
  list: { paddingBottom: SPACING.lg },
  seasons: { paddingHorizontal: SPACING.xl, paddingBottom: SPACING.md },
})
