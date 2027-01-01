/**
 * MediaSeasonFilesScreen — the files of one season (administrators): each with its episode, what it
 * is and what it is doing now; hold one to choose several.
 */
import React, { useMemo } from 'react'
import { EmptyState, Section } from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaFilesPage } from './components/MediaFilesPage.js'
import { MediaSkeleton, skeletonKeys } from './components/MediaSkeleton.js'
import { readErrorKey, formatBytes, type EpisodeTitles } from './media-files.js'
import { seasonLabelKey } from './media-series.js'
import { useFileChoice } from './use-file-choice.js'
import { useTitleFiles } from './use-media-files.js'
import { useEpisodes, useMediaLanguage } from './use-media.js'
import { useMediaT } from './use-media-t.js'

const PENDING_ROWS = 4
const PENDING = { height: 56 }

export interface MediaSeasonFilesScreenProps {
  readonly itemId: string
  /** `null`: the files that name no season. */
  readonly season: number | null
}

export function MediaSeasonFilesScreen({
  itemId,
  season,
}: MediaSeasonFilesScreenProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const read = useTitleFiles(itemId)
  const episodes = useEpisodes(itemId, season)
  const data = read.data
  const held = data?.seasons.find((entry) => entry.seasonNumber === season)
  const all = useMemo(() => data?.seasons.flatMap((entry) => [...entry.files]) ?? [], [data])
  const titles = useMemo<EpisodeTitles>(
    () =>
      new Map(
        (episodes.data ?? []).flatMap((episode) =>
          episode.episodeNumber === null || episode.episodeNumber === undefined
            ? []
            : [[episode.episodeNumber, episode.title] as const],
        ),
      ),
    [episodes.data],
  )
  const choice = useFileChoice({ itemId, files: held?.files ?? [], all, titles })
  const name =
    season === null ? t('media.files.noSeason') : t(seasonLabelKey(season), { number: season })
  return (
    <MediaFilesPage title={name} testID="media-season-files-page" docked={choice.bar}>
      {read.isError && data === undefined ? (
        <MediaErrorState
          title={t('media.files.loadFailed')}
          body={t(readErrorKey(read.error))}
          onRetry={() => void read.refetch()}
        />
      ) : data === undefined ? (
        skeletonKeys(PENDING_ROWS).map((key) => (
          // ui-check-ok: skeleton geometry only (a row height), no colour or spacing
          <MediaSkeleton key={key} testID="media-files-pending" style={PENDING} />
        ))
      ) : held === undefined ? (
        <EmptyState icon="folder" title={t('media.files.noSeasonFiles')} />
      ) : (
        <Section title={`${name} · ${formatBytes(held.bytes, locale)}`}>{choice.rows}</Section>
      )}
      {choice.sheets}
    </MediaFilesPage>
  )
}
