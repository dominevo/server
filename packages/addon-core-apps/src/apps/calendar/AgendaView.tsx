/**
 * AgendaView — the next days that have something, as a list: a day heading ("Today" highlighted) and its events.
 * Reaching the end of the list asks for the days that follow; the end of the list says when they are loading or
 * could not be read.
 */
import React, { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import { EmptyState, KitScreenScroll, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { reachedEnd, type ScrollPosition } from './agenda-more.js'
import { Row } from './kit-parts.js'
import { useCalendarText } from './use-calendar-text.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './tokens.js'
import { CalendarEventRow } from './CalendarEventRow.js'
import { isSameDay } from './calendar-dates.js'
import { longDayTitle } from './calendar-format.js'
import { agendaGroups } from './calendar-layout.js'
import type { CalendarEvent } from './calendar-types.js'
import type { AgendaMore } from './use-agenda-more.js'
import { DayWeather } from './DayWeather.js'
import type { CalendarWeather } from './use-weather-forecast.js'
import { WeatherCreditLine } from './WeatherCreditLine.js'
import { dateOfDay } from './weather-model.js'

export interface AgendaViewProps {
  readonly fromDayMs: number
  readonly toDayMs: number
  readonly todayMs: number
  readonly events: readonly CalendarEvent[]
  /** A calendar that is shown cannot be read: an empty list is then not "nothing coming up". */
  readonly blocked: boolean
  /** The reading past the first window of days; without it the list ends where its events end. */
  readonly more?: AgendaMore
  readonly locale: string
  readonly colorOf: (calendarId: string) => string
  readonly onOpenEvent: (event: CalendarEvent) => void
  readonly weather: CalendarWeather
  readonly onOpenWeather: (date: string) => void
}

const SCROLL_EVENT_MS = 100
const UNMEASURED: ScrollPosition = { offsetY: 0, viewportHeight: 0, contentHeight: 0 }

export function AgendaView({
  fromDayMs,
  toDayMs,
  todayMs,
  events,
  blocked,
  more,
  locale,
  colorOf,
  onOpenEvent,
  weather,
  onOpenWeather,
}: AgendaViewProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const groups = useMemo(
    () => agendaGroups(events, fromDayMs, toDayMs),
    [events, fromDayMs, toDayMs],
  )
  const moreState = more?.state ?? 'idle'
  const canAsk = more !== undefined && more.hasMore && moreState === 'idle'
  const nothingListed = groups.length === 0

  // Nothing in the days read so far: look further before saying nothing is coming.
  // One window at a time: each is a read of its own, and the search stops where the Agenda's reach does.
  const onEndReached = more?.onEndReached
  useEffect(() => {
    if (nothingListed && canAsk) onEndReached?.()
  }, [nothingListed, canAsk, onEndReached])

  // A list shorter than the screen never scrolls: its end is reached as soon as both are measured.
  const position = useRef<ScrollPosition>(UNMEASURED)
  const moved = useCallback(
    (next: ScrollPosition) => {
      position.current = next
      if (canAsk && reachedEnd(next)) onEndReached?.()
    },
    [canAsk, onEndReached],
  )
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent
      moved({
        offsetY: contentOffset.y,
        viewportHeight: layoutMeasurement.height,
        contentHeight: contentSize.height,
      })
    },
    [moved],
  )
  const onLayout = useCallback(
    (event: LayoutChangeEvent) =>
      moved({ ...position.current, viewportHeight: event.nativeEvent.layout.height }),
    [moved],
  )
  const onContentSizeChange = useCallback(
    (_width: number, height: number) => moved({ ...position.current, contentHeight: height }),
    [moved],
  )

  if (nothingListed && moreState === 'idle' && !canAsk) {
    return (
      <EmptyState
        icon="calendar"
        title={t(
          blocked ? 'v2.calendarApp.emptyBlocked.title' : 'v2.calendarApp.emptyAgenda.title',
        )}
        body={t(blocked ? 'v2.calendarApp.emptyBlocked.body' : 'v2.calendarApp.emptyAgenda.body')}
        testID="calendar-empty-agenda"
      />
    )
  }
  return (
    <KitScreenScroll
      contentContainerStyle={styles.content}
      onScroll={onScroll}
      scrollEventThrottle={SCROLL_EVENT_MS}
      onLayout={onLayout}
      onContentSizeChange={onContentSizeChange}
      testID="calendar-agenda-list"
    >
      {weather.credit === null || nothingListed ? null : (
        <WeatherCreditLine credit={weather.credit} />
      )}
      {groups.map((group) => {
        const today = isSameDay(group.dayMs, todayMs)
        return (
          <View key={group.dayMs} style={styles.group}>
            <View style={styles.headingRow}>
              <Text
                style={[styles.heading, { color: today ? colors.primary : colors.foregroundMuted }]}
              >
                {today
                  ? `${t('v2.calendarApp.today')} · ${longDayTitle(group.dayMs, locale)}`
                  : longDayTitle(group.dayMs, locale)}
              </Text>
              <DayWeather
                day={weather.days.get(dateOfDay(group.dayMs))}
                locale={locale}
                onOpen={onOpenWeather}
              />
            </View>
            {group.events.map((event) => (
              <CalendarEventRow
                key={`${event.calendarId}:${event.id}`}
                event={event}
                color={colorOf(event.calendarId)}
                locale={locale}
                onPress={onOpenEvent}
              />
            ))}
          </View>
        )
      })}
      {moreState === 'failed' ? (
        <Row
          label={t('v2.calendarApp.agendaMore.failed')}
          description={t('v2.calendarApp.agendaMore.retry')}
          onPress={more?.onRetry}
          testID="calendar-agenda-more-failed"
        />
      ) : moreState === 'loading' || nothingListed ? (
        <View testID="calendar-agenda-more-loading">
          <SkeletonBox style={styles.loading} />
        </View>
      ) : null}
    </KitScreenScroll>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SCREEN_GUTTER, paddingBottom: SPACING['3xl'], gap: SPACING.xl },
  group: { gap: SPACING.md },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  heading: {
    flexShrink: 1,
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.bold,
    textTransform: 'uppercase',
  },
  loading: { height: SPACING['3xl'] },
})
