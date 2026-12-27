/**
 * WeatherScreen — the Weather section: one place's forecast. The place is chosen in the chip on top and remembered for
 * the person; under it now, today's numbers, the next hours and the days to come. A day opens its hours.
 */
import React, { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { KitScreenScroll, ScreenToolbar, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { useNavigation } from '@react-navigation/native'
import type { CalendarNavigation } from './CalendarScreen.js'
import { DayWeatherSheet } from './DayWeatherSheet.js'
import { FilterChip, useDateLocale } from './kit-parts.js'
import { NOTIFY_COLUMN_WIDTH } from './NotificationsScreen.js'
import { CONTROL, RADIUS, SCREEN_GUTTER, SPACING } from './tokens.js'
import { useCalendarText, type CalendarText } from './use-calendar-text.js'
import { PAGE_REFRESH_MS, useWeatherForecast } from './use-weather-forecast.js'
import { WeatherOverview } from './WeatherOverview.js'
import { WeatherPlaceSheet } from './WeatherPlaceSheet.js'
import { WeatherProblem } from './WeatherProblem.js'
import { WeatherStaleLine } from './WeatherStaleLine.js'
import { HOME_PLACE_ID } from './weather-access.js'
import { useWeather } from './weather-context.js'
import { placeName } from './weather-messages.js'
import type { WeatherPlace } from './weather-types.js'

const NOW_TICK_MS = 60_000
/** What the page asks: every day there is, and one day of hours for the strip. */
const PAGE_HOURS = 24

export function WeatherScreen(): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const locale = useDateLocale()
  const navigation = useNavigation<CalendarNavigation>()
  const { places, placeId, choosePlace, setAdding } = useWeather()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [choosing, setChoosing] = useState(false)
  const [date, setDate] = useState<string | null>(null)
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const read = useWeatherForecast({ placeId, hours: PAGE_HOURS }, nowMs, {
    refreshMs: PAGE_REFRESH_MS,
  })
  const answer = read.data
  const openPlaces = (): void => navigation.navigate('WeatherPlaces')
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <ScreenToolbar title={t('v2.calendarApp.weather.title')} />
      <KitScreenScroll contentContainerStyle={styles.content} testID="weather-page">
        <View style={styles.column}>
          {answer?.state === 'ready' ? <WeatherStaleLine answer={answer} locale={locale} /> : null}
          <View style={styles.place}>
            <FilterChip
              label={chosenLabel(places.data, placeId, t)}
              icon={placeId === HOME_PLACE_ID ? 'house' : 'map-pin'}
              menu
              active={false}
              onPress={() => setChoosing(true)}
            />
          </View>
          {answer?.state === 'ready' ? (
            <WeatherOverview answer={answer} locale={locale} onOpenDay={setDate} />
          ) : answer === undefined && !read.isError ? (
            <View testID="weather-loading">
              <SkeletonBox style={styles.skeleton} />
            </View>
          ) : (
            <WeatherProblem
              answer={answer}
              onRetry={read.refetch}
              onChoose={() => setChoosing(true)}
              onAdd={() => {
                setAdding(true)
                openPlaces()
              }}
            />
          )}
        </View>
      </KitScreenScroll>
      <WeatherPlaceSheet
        visible={choosing}
        onClose={() => setChoosing(false)}
        onChoose={(id) => {
          choosePlace(id)
          setChoosing(false)
        }}
        onManage={() => {
          setChoosing(false)
          openPlaces()
        }}
      />
      <DayWeatherSheet
        date={date}
        placeId={placeId}
        nowMs={nowMs}
        locale={locale}
        onClose={() => setDate(null)}
      />
    </View>
  )
}

/** The name on the chip. A chosen place that the list no longer has was removed; while the list is not here nothing is claimed. */
function chosenLabel(
  places: readonly WeatherPlace[] | undefined,
  placeId: string,
  t: CalendarText,
): string {
  const chosen = places?.find((place) => place.id === placeId)
  if (chosen !== undefined) return placeName(chosen, t)
  if (placeId === HOME_PLACE_ID) return t('v2.calendarApp.weather.home')
  return t(
    places === undefined ? 'v2.calendarApp.weather.place' : 'v2.calendarApp.weather.placeRemoved',
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: {
    paddingHorizontal: SCREEN_GUTTER,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING['3xl'],
  },
  column: { width: '100%', maxWidth: NOTIFY_COLUMN_WIDTH, alignSelf: 'center', gap: SPACING.lg },
  place: { flexDirection: 'row' },
  skeleton: { height: CONTROL.lg * 6, borderRadius: RADIUS.xl },
})
