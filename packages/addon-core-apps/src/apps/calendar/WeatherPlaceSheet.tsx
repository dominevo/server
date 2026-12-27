/** WeatherPlaceSheet — choose the place of the Weather page: the home, the places of the house, the person's own, and the way to manage them. */
import React from 'react'
import { ScrollView, StyleSheet } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Section, SheetHeader, SheetModal, SkeletonBox, useKitTheme } from '@dominevo/viewer-kit'
import { ErrorState, Row } from './kit-parts.js'
import { CONTROL, RADIUS, SPACING } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import { useWeather } from './weather-context.js'
import { placeDetail, placeName } from './weather-messages.js'

export interface WeatherPlaceSheetProps {
  readonly visible: boolean
  readonly onChoose: (placeId: string) => void
  readonly onManage: () => void
  readonly onClose: () => void
}

export function WeatherPlaceSheet({
  visible,
  onChoose,
  onManage,
  onClose,
}: WeatherPlaceSheetProps): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const { places, placeId } = useWeather()
  const title = t('v2.calendarApp.weather.place')
  const list = places.data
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
      <SheetHeader title={title} onClose={onClose} testID="weather-place-header" />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        {list !== undefined ? (
          <Section>
            {list.map((place, index) => (
              <Row
                key={place.id}
                icon={place.kind === 'home' ? 'house' : 'map-pin'}
                label={placeName(place, t)}
                description={placeDetail(place)}
                checked={place.id === placeId}
                onPress={() => onChoose(place.id)}
                last={index === list.length - 1}
                testID={`weather-place-${place.id}`}
              />
            ))}
          </Section>
        ) : places.isError ? (
          <ErrorState
            title={t('v2.calendarApp.weather.places.failed')}
            onRetry={places.refetch}
            fill={false}
          />
        ) : (
          <SkeletonBox style={styles.skeleton} />
        )}
        <Section>
          <Row
            icon="settings-2"
            label={t('v2.calendarApp.weather.managePlaces')}
            onPress={onManage}
            last
            testID="weather-manage-places"
          />
        </Section>
      </ScrollView>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xl,
    gap: SPACING.lg,
    maxHeight: '85%',
  },
  scroll: { flexShrink: 1 },
  content: { gap: SPACING.lg },
  skeleton: { height: CONTROL.lg * 3, borderRadius: RADIUS.lg },
})
