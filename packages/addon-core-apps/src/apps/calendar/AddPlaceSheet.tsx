/**
 * AddPlaceSheet — find a city by name and add it. An administrator says first for whom: only for them (already chosen) or
 * for the house. The search goes out once the typing rests. What the hub refuses is said over the results, which stay.
 */
import React, { useEffect, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  EmptyState,
  SearchField,
  Section,
  SheetHeader,
  SheetModal,
  SkeletonBox,
  useCapQuery,
  useKitLanguage,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { CalendarNoticeLine } from './CalendarNoticeLine.js'
import { ErrorState, Row, SegmentedControl } from './kit-parts.js'
import { CONTROL, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import type { PlaceWriteOutcome, WeatherWrites } from './use-weather-writes.js'
import { WeatherCreditLine } from './WeatherCreditLine.js'
import { HOME_PLACE_ID } from './weather-access.js'
import { useWeather } from './weather-context.js'
import { PLACE_REFUSAL_KEYS, REASON_KEYS, placeDetail } from './weather-messages.js'
import type {
  WeatherPlaceHit,
  WeatherPlaceOwner,
  WeatherPlaceSearchAnswer,
} from './weather-types.js'

const TYPING_RESTS_MS = 400
const MIN_LETTERS = 2
const MAX_RESULTS = 8
const SEARCH_STALE_MS = 10 * 60_000

export interface AddPlaceSheetProps {
  readonly visible: boolean
  readonly admin: boolean
  readonly writes: WeatherWrites
  readonly onClose: () => void
}

export function AddPlaceSheet({
  visible,
  admin,
  writes,
  onClose,
}: AddPlaceSheetProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const title = t('v2.calendarApp.weather.add.title')
  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      dialogLabel={title}
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.background, paddingBottom: insets.bottom + SPACING.xl },
      ]}
    >
      <SheetHeader title={title} onClose={onClose} testID="weather-add-header" />
      {/* Mounted with the sheet, so every opening starts empty and "Only for me". */}
      {visible ? <AddPlaceBody admin={admin} writes={writes} onClose={onClose} /> : null}
    </SheetModal>
  )
}

/** The text once the typing rests, and long enough to be a search. */
function useRestedQuery(text: string): string | null {
  const [rested, setRested] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setRested(text.trim()), TYPING_RESTS_MS)
    return () => clearTimeout(timer)
  }, [text])
  return rested.length >= MIN_LETTERS && rested === text.trim() ? rested : null
}

function AddPlaceBody({
  admin,
  writes,
  onClose,
}: Omit<AddPlaceSheetProps, 'visible'>): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const { resolved } = useKitLanguage()
  const { places, placeId, choosePlace } = useWeather()
  const [owner, setOwner] = useState<WeatherPlaceOwner>('mine')
  const [text, setText] = useState('')
  const [refusal, setRefusal] = useState<PlaceWriteOutcome>(null)
  const query = useRestedQuery(text)
  const search = useCapQuery<WeatherPlaceSearchAnswer | null>(
    'weatherForecast',
    'searchPlaces',
    { query: query ?? '', locale: resolved, limit: MAX_RESULTS },
    { enabled: query !== null, retry: false, staleTimeMs: SEARCH_STALE_MS },
  )

  const add = async (hit: WeatherPlaceHit): Promise<void> => {
    if (writes.adding) return
    setRefusal(null)
    const { name, region, country, latitude, longitude, timeZone } = hit
    const added = await writes.add(owner, { name, region, country, latitude, longitude, timeZone })
    setRefusal(added.refusal)
    if (added.refusal !== null) return
    // The page was on a home without a position, so it had nothing to show: it shows the place just added.
    const home = places.data?.find((place) => place.id === HOME_PLACE_ID)
    if (added.placeId !== null && placeId === HOME_PLACE_ID && home?.hasPosition === false)
      choosePlace(added.placeId)
    onClose()
  }
  const typed = text.trim()
  const answer = query === null ? undefined : (search.data ?? undefined)
  const waiting =
    typed.length >= MIN_LETTERS && answer === undefined && !(query !== null && search.isError)
  return (
    <>
      {admin ? (
        <View style={styles.owner}>
          <Text style={[styles.label, { color: colors.foregroundMuted }]}>
            {t('v2.calendarApp.weather.add.for')}
          </Text>
          <SegmentedControl<WeatherPlaceOwner>
            options={[
              { value: 'mine', label: t('v2.calendarApp.weather.add.forMe') },
              { value: 'house', label: t('v2.calendarApp.weather.add.forHouse') },
            ]}
            value={owner}
            onChange={(next) => {
              setOwner(next)
              setRefusal(null)
            }}
          />
        </View>
      ) : null}
      <SearchField
        value={text}
        onChange={(next) => {
          setText(next)
          // It was about the results of the search before.
          setRefusal(null)
        }}
        placeholder={t('v2.calendarApp.weather.add.search')}
        autoFocus
        testID="weather-search"
      />
      {refusal === null ? null : (
        <CalendarNoticeLine
          card
          tone={colors.danger}
          text={t(PLACE_REFUSAL_KEYS[refusal])}
          testID="weather-add-refused"
        />
      )}
      {typed.length < MIN_LETTERS ? (
        <Text style={[styles.hint, { color: colors.foregroundMuted }]}>
          {t('v2.calendarApp.weather.add.short')}
        </Text>
      ) : waiting ? (
        <View testID="weather-search-waiting">
          <SkeletonBox style={styles.skeleton} />
        </View>
      ) : (
        <SearchResults
          answer={answer}
          onRetry={() => void search.refetch()}
          onAdd={(hit) => void add(hit)}
        />
      )}
    </>
  )
}

interface SearchResultsProps {
  /** `undefined`: the call failed. */
  readonly answer: WeatherPlaceSearchAnswer | undefined
  readonly onRetry: () => void
  readonly onAdd: (hit: WeatherPlaceHit) => void
}

function SearchResults({ answer, onRetry, onAdd }: SearchResultsProps): React.JSX.Element {
  const t = useCalendarText()
  if (answer === undefined || answer.state === 'failed') {
    return (
      <ErrorState
        title={t('v2.calendarApp.weather.add.failed')}
        body={t(
          answer === undefined ? 'v2.calendarApp.weather.state.failed' : REASON_KEYS[answer.reason],
        )}
        onRetry={onRetry}
        fill={false}
        testID="weather-search-failed"
      />
    )
  }
  if (answer.state === 'busy') {
    return (
      <EmptyState
        fill={false}
        icon="search"
        title={t('v2.calendarApp.weather.add.busy')}
        action={{ label: t('v2.calendarApp.weather.add.retry'), onPress: onRetry }}
        testID="weather-search-busy"
      />
    )
  }
  const { places, credit } = answer
  return (
    <>
      {places.length === 0 ? (
        <EmptyState
          fill={false}
          icon="search"
          title={t('v2.calendarApp.weather.add.nothing')}
          body={t('v2.calendarApp.weather.add.nothingBody')}
          testID="weather-search-nothing"
        />
      ) : (
        <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
          <Section>
            {places.map((hit, index) => (
              <Row
                key={`${hit.latitude}:${hit.longitude}`}
                icon="map-pin"
                label={hit.name}
                description={placeDetail(hit)}
                action
                onPress={() => onAdd(hit)}
                last={index === places.length - 1}
                testID={`weather-hit-${index}`}
              />
            ))}
          </Section>
        </ScrollView>
      )}
      <WeatherCreditLine credit={credit} />
    </>
  )
}

const styles = StyleSheet.create({
  sheet: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xl,
    gap: SPACING.lg,
    maxHeight: '85%',
  },
  owner: { gap: SPACING.md },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.medium },
  hint: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.regular },
  scroll: { flexShrink: 1 },
  skeleton: { height: CONTROL.lg * 3, borderRadius: RADIUS.lg },
})
