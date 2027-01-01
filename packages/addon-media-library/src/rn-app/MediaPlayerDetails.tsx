/**
 * MediaPlayerDetails — everything known about what plays, opened from the player: the sheet of an
 * episode, or of a film or video. It only tells: the title is playing already, and goes on.
 */
import React from 'react'
import type { MediaItemDetail } from './media-model.js'
import { detailFacts, ratingAndRuntime } from './media-watchlist.js'
import { episodeThumbPath } from './media-watched.js'
import { MediaEpisodeSheet } from './components/MediaEpisodeSheet.js'
import { MediaSeriesInfoSheet } from './components/MediaSeriesInfoSheet.js'
import { useItemDetails, useMediaUrls } from './use-media.js'
import { useMediaT } from './use-media-t.js'

export interface MediaPlayerDetailsProps {
  readonly item: MediaItemDetail
  /** The series of an episode, for the picture of one that has none. */
  readonly series: MediaItemDetail | null
  readonly onClose: () => void
}

export function MediaPlayerDetails(props: MediaPlayerDetailsProps): React.JSX.Element {
  const urls = useMediaUrls()
  const { item, series, onClose } = props
  if (item.kind !== 'episode') return <TitleDetails {...props} />
  return (
    <MediaEpisodeSheet
      episode={item}
      picture={urls.resolve(episodeThumbPath(item, series))}
      headersFor={urls.headersFor}
      onClose={onClose}
    />
  )
}

function TitleDetails({ item, onClose }: MediaPlayerDetailsProps): React.JSX.Element {
  const t = useMediaT()
  const urls = useMediaUrls()
  const details = useItemDetails(item.id)
  return (
    <MediaSeriesInfoSheet
      heading={t(item.kind === 'movie' ? 'media.movie.info' : 'media.player.details.video')}
      info={{
        title: item.title,
        picture: urls.resolve(item.fanartPath ?? item.posterPath),
        meta: [
          ...(item.year === null ? [] : [item.year.toString()]),
          ...ratingAndRuntime(details.data, item.durationMs),
        ],
        overview: item.overview ?? null,
        watched: 0,
        total: 0,
        facts: detailFacts(details.data),
      }}
      read={details}
      headersFor={urls.headersFor}
      onClose={onClose}
    />
  )
}
