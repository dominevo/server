/**
 * MediaCatalogueCalendar — what the followed titles bring out from today on, a day at a time. A title
 * of today that the library holds already says so.
 */
import React from 'react'
import { View } from 'react-native'
import { EmptyState } from '@dominevo/viewer-kit'
import type { FollowCalendarItem } from '@dominevo/types'
import {
  CALENDAR_DAYS,
  calendarDays,
  dayHeading,
  type CalendarDay,
  type FollowPill,
} from '../media-catalogue.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaT } from '../use-media-t.js'
import {
  CatalogueHeading,
  CatalogueList,
  CataloguePill,
  type CatalogueShape,
  type ListQuery,
} from './MediaCatalogueParts.js'
import { MediaCatalogueRow } from './MediaCatalogueRow.js'
import { episodeName } from './MediaCatalogueWanted.js'

/** Most days bring out one title, some two. */
export const CALENDAR_SHAPE: CatalogueShape = { headingEvery: 2 }

const ARRIVED: FollowPill = { tone: 'online', key: 'media.catalogue.arrived' }
const UPCOMING: FollowPill = { tone: 'unknown', key: 'media.catalogue.upcoming' }

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

export function MediaCatalogueCalendar({
  query,
}: {
  readonly query: ListQuery<FollowCalendarItem>
}): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const now = Date.now()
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
        const days = calendarDays(items, now)
        if (days.length === 0)
          return (
            <EmptyState
              icon="calendar"
              title={t('media.catalogue.nothingAhead', { days: CALENDAR_DAYS })}
            />
          )
        return days.map((day) => (
          <View key={day.date} testID={`media-calendar-${day.date}`}>
            <CatalogueHeading text={heading(day)} strong={day.today} />
            {day.items.map((item, index) => (
              <MediaCatalogueRow
                key={
                  item.kind === 'movie'
                    ? item.followId
                    : `${item.followId}-${item.season}x${item.episode}`
                }
                first={index === 0}
                title={item.kind === 'movie' ? item.title : item.seriesTitle}
                line={
                  item.kind === 'movie' ? t('media.catalogue.movieComesOut') : episodeName(item)
                }
                end={<CataloguePill pill={item.hasFile === true ? ARRIVED : UPCOMING} />}
              />
            ))}
          </View>
        ))
      }}
    </CatalogueList>
  )
}
