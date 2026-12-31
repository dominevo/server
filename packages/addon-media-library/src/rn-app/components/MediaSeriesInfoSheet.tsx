/**
 * MediaSeriesInfoSheet — everything the hub says about a series or a film, in the detail sheet the
 * episodes have: the picture, the title, year, seasons, rating and running time, how much is
 * watched, the whole description and who made it. Nothing to play or mark: the page behind has it.
 */
import React from 'react'
import type { MediaUrls } from '../media-urls.js'
import type { DetailFact } from '../media-watchlist.js'
import { useMediaT } from '../use-media-t.js'
import { MediaDetailBody, MediaDetailSheet } from './MediaDetailSheet.js'

export interface MediaSeriesInfo {
  readonly title: string
  /** The backdrop, else the poster. */
  readonly picture: string | null
  /** Year, seasons, rating, running time: the known ones. */
  readonly meta: readonly string[]
  readonly overview: string | null
  readonly watched: number
  readonly total: number
  /** Genres and credits the hub knows; an empty one is absent. */
  readonly facts: readonly DetailFact[]
}

/** How the read of the facts stands: not yet known is not the same as nothing to say. */
export interface MediaInfoRead {
  readonly isPending: boolean
  readonly isError: boolean
  readonly refetch: () => unknown
}

export interface MediaSeriesInfoSheetProps {
  /** `null` closes the sheet. */
  readonly info: MediaSeriesInfo | null
  /** The sheet's heading; a series by default. */
  readonly heading?: string
  readonly read: MediaInfoRead
  readonly headersFor: MediaUrls['headersFor']
  readonly onClose: () => void
}

export function MediaSeriesInfoSheet({
  info,
  heading,
  read,
  headersFor,
  onClose,
}: MediaSeriesInfoSheetProps): React.JSX.Element {
  const t = useMediaT()
  return (
    <MediaDetailSheet visible={info !== null} onClose={onClose} testID="media-series-info-sheet">
      {info === null ? null : (
        <MediaDetailBody
          heading={heading ?? t('media.series.info')}
          onClose={onClose}
          picture={{ uri: info.picture, headersFor }}
          title={info.title}
          meta={info.meta}
          note={
            info.total > 0
              ? t('media.series.episodesWatched', { watched: info.watched, total: info.total })
              : null
          }
          overview={info.overview}
          noOverview={t('media.series.noOverview')}
          failed={
            read.isError
              ? {
                  testID: 'media-info-failed',
                  message: t('media.info.readFailed'),
                  onRetry: () => void read.refetch(),
                }
              : null
          }
          boxes={[
            {
              testID: 'media-info-facts',
              facts: info.facts.map(({ key, value }) => ({
                label: t(`media.info.${key}`),
                value,
              })),
            },
          ]}
          pending={read.isPending}
        />
      )}
    </MediaDetailSheet>
  )
}
