/**
 * WeatherProblem — what is said in place of a forecast: the home has no position, the place was removed, there is no
 * forecast (with the reason the hub gives), or the call failed. An administrator gets the way to set the position;
 * everybody else a plain sentence.
 */
import React from 'react'
import { Linking, StyleSheet, View } from 'react-native'
import { EmptyState, logger, useHubUrl, useKitIsAdmin } from '@dominevo/viewer-kit'
import { Button, ErrorState } from './kit-parts.js'
import { SPACING } from './tokens.js'
import { useCalendarText } from './use-calendar-text.js'
import { unavailableText } from './weather-messages.js'
import type { WeatherForecastAnswer } from './weather-types.js'

/** The page of the hub's own administration that holds the position of the home. */
const SITE_LOCATION_PATH = '/system/settings'

export interface WeatherProblemProps {
  /** `undefined`: the call failed. */
  readonly answer: Exclude<WeatherForecastAnswer, { readonly state: 'ready' }> | undefined
  readonly onRetry: () => void
  /** Absent where there is no choice of places (a day's hours over the calendar). */
  readonly onChoose?: () => void
  readonly onAdd?: () => void
}

export function WeatherProblem({
  answer,
  onRetry,
  onChoose,
  onAdd,
}: WeatherProblemProps): React.JSX.Element {
  const t = useCalendarText()
  const admin = useKitIsAdmin()
  const hubUrl = useHubUrl()
  const setPosition = (): void =>
    void Linking.openURL(hubUrl(SITE_LOCATION_PATH)).catch((error: unknown) =>
      logger.warn('calendar', 'the settings of the hub did not open', { error: String(error) }),
    )
  if (answer === undefined)
    return (
      <ErrorState
        title={t('v2.calendarApp.weather.state.unavailable.title')}
        body={t('v2.calendarApp.weather.state.failed')}
        onRetry={onRetry}
        fill={false}
      />
    )
  switch (answer.state) {
    case 'home-not-set': {
      const addCity =
        onAdd === undefined
          ? undefined
          : {
              label: t('v2.calendarApp.weather.state.addCity'),
              onPress: onAdd,
              testID: 'weather-add-city',
            }
      const setHome = {
        label: t('v2.calendarApp.weather.state.noHome.set'),
        onPress: setPosition,
        testID: 'weather-set-home',
      }
      return (
        <View testID="weather-no-home">
          <EmptyState
            fill={false}
            icon="map-pin-off"
            title={t('v2.calendarApp.weather.state.noHome.title')}
            body={t(
              admin
                ? 'v2.calendarApp.weather.state.noHome.adminBody'
                : 'v2.calendarApp.weather.state.noHome.body',
            )}
            action={admin ? setHome : addCity}
          />
          {admin && addCity !== undefined ? (
            <View style={styles.second}>
              <Button
                kind="secondary"
                label={addCity.label}
                onPress={addCity.onPress}
                testID={addCity.testID}
              />
            </View>
          ) : null}
        </View>
      )
    }
    case 'place-removed':
      return (
        <EmptyState
          fill={false}
          icon="map-pin-off"
          title={t('v2.calendarApp.weather.state.removed.title')}
          body={t('v2.calendarApp.weather.state.removed.body')}
          action={
            onChoose === undefined
              ? undefined
              : {
                  label: t('v2.calendarApp.weather.state.choose'),
                  onPress: onChoose,
                  testID: 'weather-choose',
                }
          }
          testID="weather-place-removed"
        />
      )
    case 'unavailable':
      // A place the hub does not know for this person is, for them, one that is gone.
      if (answer.reason === 'place-not-found')
        return (
          <WeatherProblem
            answer={{ state: 'place-removed' }}
            onRetry={onRetry}
            onChoose={onChoose}
            onAdd={onAdd}
          />
        )
      return (
        <ErrorState
          title={t('v2.calendarApp.weather.state.unavailable.title')}
          body={unavailableText(answer, t)}
          onRetry={onRetry}
          fill={false}
          testID="weather-unavailable"
        />
      )
  }
}

const styles = StyleSheet.create({
  second: { alignItems: 'center', marginTop: SPACING.md },
})
