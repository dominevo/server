/**
 * MediaCatalogueCalendar — what the followed titles bring out from today on, a day at a time. A title
 * of today that the library holds already says so. The covers are those of the followed titles, which is
 * another read: without it the days are all there, and a line says what is not.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { EmptyState, useKitTheme } from '@dominevo/viewer-kit'
import type { Followed, FollowCalendarItem } from '@dominevo/types'
import {
  CALENDAR_DAYS,
  calendarDays,
  dayHeading,
  type CalendarDay,
  type FollowPill,
} from '../media-catalogue.js'
import { matching } from '../media-fuzzy.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaLanguage, useMediaUrls } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import {
  CatalogueHeading,
  CatalogueList,
  CatalogueNotice,
  CataloguePill,
  episodeName,
  type CatalogueShape,
  type ListQuery,
} from './MediaCatalogueParts.js'
import { MediaCatalogueRow } from './MediaCatalogueRow.js'

/** Most days bring out one title, some two. */
export const CALENDAR_SHAPE: CatalogueShape = { poster: true, headingEvery: 2 }

const ARRIVED: FollowPill = { tone: 'online', key: 'media.catalogue.arrived' }
const UPCOMING: FollowPill = { tone: 'unknown', key: 'media.catalogue.upcoming' }

const titleOf = (item: FollowCalendarItem): string =>
  item.kind === 'movie' ? item.title : item.seriesTitle

const releases = (days: readonly CalendarDay[]): number =>
  days.reduce((sum, day) => sum + day.items.length, 0)

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

export interface MediaCatalogueCalendarProps {
  readonly query: ListQuery<FollowCalendarItem>
  /** The titles they are of: where a cover and the page of a title come from. */
  readonly followed: ListQuery<Followed>
  readonly onOpen: (entry: Followed) => void
  /** The text looked for in the titles; empty shows every release. */
  readonly search: string
  readonly onClearSearch: () => void
}

export function MediaCatalogueCalendar({
  query,
  followed,
  onOpen,
  search,
  onClearSearch,
}: MediaCatalogueCalendarProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const language = useMediaLanguage()
  const urls = useMediaUrls()
  const now = Date.now()
  const titles = new Map(followed.data?.map((entry) => [entry.id, entry]))
  const heading = (day: CalendarDay): string => {
    const words = dayHeading(day.date, { now, language })
    return day.today ? t('media.catalogue.todayHeading', { day: words }) : capitalized(words)
  }
  return (
    <CatalogueList
      query={query}
      failedTitle={t('media.catalogue.calendarFailed')}
      shape={CALENDAR_SHAPE}
    >
      {(items) => {
        const all = calendarDays(items, now)
        const days = search === '' ? all : calendarDays(matching(items, search, titleOf), now)
        if (all.length > 0 && days.length === 0)
          return (
            <EmptyState
              icon="search"
              title={t('media.catalogue.calendarNoMatch', { query: search })}
              body={t('media.catalogue.calendarNoMatchBody')}
              action={{ label: t('media.catalogue.clearSearch'), onPress: onClearSearch }}
            />
          )
        if (days.length === 0)
          return (
            <EmptyState
              icon="calendar"
              title={t('media.catalogue.nothingAhead', { days: CALENDAR_DAYS })}
            />
          )
        const list = days.map((day) => (
          <View key={day.date} testID={`media-calendar-${day.date}`}>
            <CatalogueHeading text={heading(day)} strong={day.today} />
            {day.items.map((item, index) => {
              const entry = titles.get(item.followId)
              const pill = item.hasFile === true ? ARRIVED : UPCOMING
              return (
                <MediaCatalogueRow
                  key={
                    item.kind === 'movie'
                      ? item.followId
                      : `${item.followId}-${item.season}x${item.episode}`
                  }
                  first={index === 0}
                  title={titleOf(item)}
                  line={
                    item.kind === 'movie' ? t('media.catalogue.movieComesOut') : episodeName(item)
                  }
                  poster={{
                    uri: urls.resolve(entry?.posterPath ?? entry?.onlinePosterUrl ?? null),
                    headersFor: urls.headersFor,
                  }}
                  end={<CataloguePill pill={pill} />}
                  endLabel={t(pill.key, pill.values)}
                  testID={`media-calendar-row-${item.followId}`}
                  {...(entry === undefined ? {} : { onPress: () => onOpen(entry) })}
                />
              )
            })}
          </View>
        ))
        return (
          <>
            {followed.isError && followed.data === undefined ? (
              <CatalogueNotice
                testID="media-catalogue-covers-unread"
                text={t('media.catalogue.coversUnread')}
                onRetry={() => void followed.refetch()}
              />
            ) : null}
            {search === '' ? null : (
              <Text style={[styles.found, { color: colors.foregroundMuted }]}>
                {t('media.catalogue.releasesOf', { count: releases(days), total: releases(all) })}
              </Text>
            )}
            {list}
          </>
        )
      }}
    </CatalogueList>
  )
}

const styles = StyleSheet.create({
  found: { fontSize: TYPOGRAPHY.size.sm, paddingTop: SPACING.md },
})
