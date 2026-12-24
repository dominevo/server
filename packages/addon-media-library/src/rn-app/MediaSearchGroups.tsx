/**
 * MediaSearchGroups — the people and the episodes a search found, under the titles: plain
 * headings and the rows the app already has. A person opens the titles they worked on; an episode
 * opens its series on that episode.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { MediaPersonPhoto } from './components/MediaCastRow.js'
import type { MediaEpisodeHit, MediaPersonHit, SearchGroup } from './media-browse.js'
import { personPath, playPath, seriesPath } from './media-routes.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useMediaUrls } from './use-media.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

const PHOTO = 48
const CHEVRON = 18
const ROW_MIN_HEIGHT = 56

export interface SearchHeadingProps {
  readonly title: string
  readonly shown: number
  readonly total: number
}

/** A group's name, with "12 of 34" when the group holds more than it shows. */
export function SearchHeading({ title, shown, total }: SearchHeadingProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <View style={styles.headingRow}>
      <Text style={[styles.heading, { color: colors.foreground }]} accessibilityRole="header">
        {title}
      </Text>
      {total > shown ? (
        <Text style={[styles.partial, { color: colors.foregroundMuted }]}>
          {t('media.search.group.partial', { shown, total })}
        </Text>
      ) : null}
    </View>
  )
}

/** The episode as "2x05", or nothing when the hub does not know where it sits. */
function episodeNumber(hit: MediaEpisodeHit): string | null {
  if (hit.seasonNumber === null || hit.episodeNumber === null) return null
  return `${hit.seasonNumber}x${String(hit.episodeNumber).padStart(2, '0')}`
}

function episodeLine(hit: MediaEpisodeHit): string | null {
  const number = episodeNumber(hit)
  if (hit.seriesTitle === null) return number
  return number === null ? hit.seriesTitle : `${hit.seriesTitle} · ${number}`
}

export interface MediaSearchGroupsProps {
  readonly people: SearchGroup<MediaPersonHit>
  readonly episodes: SearchGroup<MediaEpisodeHit>
}

export function MediaSearchGroups({
  people,
  episodes,
}: MediaSearchGroupsProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const urls = useMediaUrls()
  if (people.items.length === 0 && episodes.items.length === 0) return null
  const chevron = <Icon name="chevron-right" size={CHEVRON} color={colors.foregroundSubtle} />
  return (
    <View>
      {people.items.length > 0 ? (
        <View style={styles.section} testID="media-search-people">
          <SearchHeading
            title={t('media.search.group.people')}
            shown={people.items.length}
            total={people.total}
          />
          {people.items.map((person) => {
            const titles =
              person.titleCount === 1
                ? t('media.search.person.titles.one')
                : t('media.search.person.titles.other', { count: person.titleCount })
            return (
              <Pressable
                key={person.id}
                accessibilityRole="button"
                accessibilityLabel={`${person.name}, ${titles}`}
                testID={`media-search-person-${person.id}`}
                style={styles.row}
                onPress={() => {
                  haptics.tap()
                  nav.open(personPath(person.id))
                }}
              >
                <MediaPersonPhoto
                  member={person}
                  size={PHOTO}
                  resolve={urls.resolve}
                  headersFor={urls.headersFor}
                />
                <View style={styles.text}>
                  <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
                    {person.name}
                  </Text>
                  <Text style={[styles.sub, { color: colors.foregroundMuted }]} numberOfLines={1}>
                    {titles}
                  </Text>
                </View>
                {chevron}
              </Pressable>
            )
          })}
        </View>
      ) : null}
      {episodes.items.length > 0 ? (
        <View style={styles.section} testID="media-search-episodes">
          <SearchHeading
            title={t('media.search.group.episodes')}
            shown={episodes.items.length}
            total={episodes.total}
          />
          {episodes.items.map((episode) => {
            const line = episodeLine(episode)
            return (
              <Pressable
                key={episode.id}
                accessibilityRole="button"
                accessibilityLabel={line === null ? episode.title : `${episode.title}, ${line}`}
                testID={`media-search-episode-${episode.id}`}
                style={styles.row}
                onPress={() => {
                  haptics.tap()
                  nav.open(
                    episode.seriesId === null
                      ? playPath(episode.id)
                      : seriesPath(episode.seriesId, episode.seasonNumber, episode.id),
                  )
                }}
              >
                <View style={styles.text}>
                  <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
                    {episode.title}
                  </Text>
                  {line !== null ? (
                    <Text style={[styles.sub, { color: colors.foregroundMuted }]} numberOfLines={1}>
                      {line}
                    </Text>
                  ) : null}
                </View>
                {chevron}
              </Pressable>
            )
          })}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  section: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING['2xl'], gap: SPACING.sm },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: SPACING.lg,
    paddingBottom: SPACING.md,
  },
  heading: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  partial: { fontSize: TYPOGRAPHY.size.sm },
  row: { minHeight: ROW_MIN_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  text: { flex: 1, gap: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  sub: { fontSize: TYPOGRAPHY.size.sm },
})
