/**
 * MediaCatalogueWanted — what is out and not in the library: on a phone the episodes of each followed
 * series under its name, then the movies; in the card of a computer one list, the series' name on each
 * row. A list shows its first rows and offers the rest.
 */
import React, { useState } from 'react'
import { View } from 'react-native'
import { EmptyState, MenuRow } from '@dominevo/viewer-kit'
import type { Wanted, WantedEpisode, WantedMovie } from '@dominevo/types'
import { outPhrase, wantedGroups, type FollowPill } from '../media-catalogue.js'
import { episodeCode } from '../media-progress.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import {
  CatalogueHeading,
  CatalogueList,
  CataloguePill,
  usePhrases,
  type CatalogueShape,
  type ListQuery,
} from './MediaCatalogueParts.js'
import { MediaCatalogueRow } from './MediaCatalogueRow.js'

/** A series just followed may lack all of its episodes: this many are listed before "all". */
export const WANTED_FIRST = 8

const WANTED_SHAPE: CatalogueShape = { headingEvery: 4 }
/** Under what is followed, in the same column. */
export const WANTED_CARD_SHAPE: CatalogueShape = { share: 0.4 }

const MISSING: FollowPill = { tone: 'degraded', key: 'media.catalogue.missing' }

export interface MediaCatalogueWantedProps {
  readonly query: ListQuery<Wanted>
  /** One list without headings, for the card that already has one. */
  readonly flat?: boolean
}

export function MediaCatalogueWanted({
  query,
  flat = false,
}: MediaCatalogueWantedProps): React.JSX.Element {
  const t = useMediaT()
  return (
    <CatalogueList
      query={query}
      failedTitle={t('media.catalogue.wantedFailed')}
      shape={flat ? WANTED_CARD_SHAPE : WANTED_SHAPE}
    >
      {(rows) => {
        if (rows.length === 0)
          return <EmptyState icon="check" title={t('media.catalogue.nothingMissing')} />
        const { series, movies } = wantedGroups(rows)
        if (flat)
          return (
            <WantedGroup
              id="all"
              title={null}
              rows={[...series.flatMap((group) => group.episodes), ...movies]}
            />
          )
        return (
          <View>
            {series.map((group) => (
              <WantedGroup
                key={group.followId}
                id={group.followId}
                title={group.title}
                rows={group.episodes}
              />
            ))}
            {movies.length === 0 ? null : (
              <WantedGroup id="movies" title={t('media.nav.movies')} rows={movies} />
            )}
          </View>
        )
      }}
    </CatalogueList>
  )
}

interface WantedGroupProps {
  readonly id: string
  /** `null` for a list that mixes the titles: each row then names its own. */
  readonly title: string | null
  readonly rows: readonly (WantedEpisode | WantedMovie)[]
}

function WantedGroup({ id, title, rows }: WantedGroupProps): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const say = usePhrases()
  const [whole, setWhole] = useState(false)
  const now = Date.now()
  const shown = whole ? rows : rows.slice(0, WANTED_FIRST)
  return (
    <View testID={`media-wanted-${id}`}>
      {title === null ? null : <CatalogueHeading text={title} />}
      {shown.map((row, index) => (
        <MediaCatalogueRow
          key={row.kind === 'movie' ? row.followId : `${row.followId}/${row.season}x${row.episode}`}
          first={index === 0}
          title={
            row.kind === 'movie'
              ? row.title
              : title === null
                ? `${row.seriesTitle} · ${episodeName(row)}`
                : episodeName(row)
          }
          line={say([outPhrase(row, { now, language })])}
          end={<CataloguePill pill={MISSING} />}
        />
      ))}
      {shown.length === rows.length ? null : (
        <MenuRow
          label={t('media.catalogue.showAll', { count: rows.length })}
          testID={`media-wanted-all-${id}`}
          onPress={() => setWhole(true)}
        />
      )}
    </View>
  )
}

/** "S02E05 · The red signal"; an episode without a title is its number. */
export function episodeName(row: {
  readonly season: number
  readonly episode: number
  readonly title: string | null
}): string {
  const code = episodeCode({ seasonNumber: row.season, episodeNumber: row.episode })
  return row.title === null ? code : `${code} · ${row.title}`
}
