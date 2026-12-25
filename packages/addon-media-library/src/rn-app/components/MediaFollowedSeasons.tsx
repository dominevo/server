/**
 * MediaFollowedSeasons — the episodes of a followed series, a season under the other, the newest
 * first. A season opens on what is missing and what is still to come; what the library already holds is
 * one tap further. A long season shows its first rows and offers the rest.
 * The seasons it is not followed from are named and nothing else.
 */
import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { EmptyState, haptics, MenuRow, useKitTheme } from '@dominevo/viewer-kit'
import {
  episodeLine,
  episodePill,
  episodeState,
  openSeasons,
  seasonPill,
  type FollowedEpisodes,
  type FollowedSeason,
} from '../media-followed.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import { CatalogueHeading, CataloguePill, episodeName, usePhrases } from './MediaCatalogueParts.js'
import { MediaCatalogueRow } from './MediaCatalogueRow.js'

/** A series just followed may lack whole seasons: this many rows of each are listed before "all". */
export const SEASON_FIRST = 8

export interface MediaFollowedSeasonsProps {
  readonly episodes: FollowedEpisodes
  readonly now: number
  /** On a computer the newest few seasons that lack something are open, on a phone the newest one. */
  readonly roomy: boolean
}

export function MediaFollowedSeasons({
  episodes,
  now,
  roomy,
}: MediaFollowedSeasonsProps): React.JSX.Element {
  const t = useMediaT()
  /** The seasons the person opened or closed: the rest are as `openSeasons` has them. */
  const [chosen, setChosen] = useState<Readonly<Record<number, boolean>>>({})
  const { seasons, before } = episodes
  const opened = openSeasons(seasons, roomy)
  const isOpen = (season: number): boolean => chosen[season] ?? opened.includes(season)
  return (
    <View testID="media-followed-seasons">
      {seasons.length > 0 ? null : (
        <EmptyState icon="calendar" title={t('media.catalogue.noEpisodes')} />
      )}
      {seasons.map((season) => {
        const open = isOpen(season.season)
        return (
          <View key={season.season}>
            <CatalogueHeading
              text={t('media.series.season', { number: season.season })}
              note={t('media.catalogue.seasonHave', {
                have: season.held,
                total: season.episodes.length,
              })}
              end={<CataloguePill pill={seasonPill(season)} />}
              open={open}
              testID={`media-season-${season.season}`}
              onPress={() => setChosen({ ...chosen, [season.season]: !open })}
            />
            {open ? <SeasonRows season={season} now={now} /> : null}
          </View>
        )
      })}
      {before === null ? null : (
        <CatalogueHeading
          faded
          text={
            before.from === before.to
              ? t('media.series.season', { number: before.from })
              : t('media.catalogue.seasonRange', { from: before.from, to: before.to })
          }
          note={t(
            before.from === before.to
              ? 'media.catalogue.seasonNotFollowed'
              : 'media.catalogue.seasonsNotFollowed',
          )}
        />
      )}
    </View>
  )
}

interface SeasonRowsProps {
  readonly season: FollowedSeason
  readonly now: number
}

function SeasonRows({ season, now }: SeasonRowsProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const language = useMediaLanguage()
  const say = usePhrases()
  /** Also what the library holds: asked for, so every row is shown. */
  const [all, setAll] = useState(false)
  const [uncut, setUncut] = useState(false)
  // a season with everything in the library has nothing else to show
  const whole = season.held === season.episodes.length
  const rows =
    all || whole
      ? season.episodes
      : season.episodes.filter((episode) => episodeState(episode, now) !== 'held')
  const shown = all || uncut ? rows : rows.slice(0, SEASON_FIRST)
  return (
    <View>
      {shown.map((episode, index) => (
        <MediaCatalogueRow
          key={episode.episode}
          testID={`media-episode-${episode.season}-${episode.episode}`}
          first={index === 0}
          title={episodeName(episode)}
          line={say([episodeLine(episode, { now, language })])}
          end={<CataloguePill pill={episodePill(episode, now)} />}
        />
      ))}
      {shown.length === rows.length ? null : (
        <MenuRow
          label={t('media.catalogue.showAll', { count: rows.length })}
          testID={`media-season-${season.season}-all`}
          onPress={() => setUncut(true)}
        />
      )}
      {whole || season.held === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          testID={`media-season-${season.season}-held`}
          style={[styles.more, { borderTopColor: colors.border }]}
          onPress={() => {
            haptics.tap()
            setAll(!all)
          }}
        >
          <Text style={[styles.moreText, { color: colors.primary }]}>
            {t(all ? 'media.catalogue.hideInLibrary' : 'media.catalogue.showInLibrary', {
              count: season.held,
            })}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  more: { borderTopWidth: 1, paddingVertical: SPACING.lg },
  moreText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
})
