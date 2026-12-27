/**
 * Entry of the Calendar rn-plugin: a month / week / day view and an agenda over the hub's calendars, with an event form
 * for a session that holds `calendars.edit`. The host loads the bundle, checks `hostApi` (it must equal `hostApi` of the app's
 * entry in `src/core-apps.ts`) and mounts the default export with `{ appId, initialPath }`.
 *
 * The app owns a small native stack: its root is the bottom bar with the app's sections (`CalendarSections`), and the
 * page of one calendar's reminders and the weather's places are pushed over it. The host owns the top bar and the system Back, which closes the
 * pushed page, then returns to the first section, then yields (`use-calendar-back`). A landing target (`day:` / `event:`)
 * arrives as the `target` launch param. The Calendar and the Agenda read it where they are: an event opens in either,
 * a day moves the person to the Calendar; from the other two sections the Calendar is shown first. The bar reads it
 * even while the pushed page covers it: a day link then moves the Calendar underneath, unseen until that page is closed.
 */
import React, { useRef } from 'react'
import { useKitTheme } from '@dominevo/viewer-kit'
import { NavigationContainer, type NavigationContainerRefHandle } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { CalendarGate } from './CalendarGate.js'
import { CalendarSections } from './CalendarSections.js'
import { NotifyCalendarScreen } from './NotifyCalendarScreen.js'
import { CalendarNotifyProvider } from './calendar-notify-context.js'
import { CalendarPrefsProvider } from './calendar-prefs-context.js'
import { CalendarSectionsProvider } from './calendar-sections-context.js'
import { CalendarDayProvider } from './calendar-day-context.js'
import { WeatherProvider } from './weather-context.js'
import { WeatherPlacesScreen } from './WeatherPlacesScreen.js'
import { useCalendarBack } from './use-calendar-back.js'

/** The host API this bundle is built against: equal to the `hostApi` of the calendar entry in `src/core-apps.ts`. */
export const hostApi = 25

const Stack = createNativeStackNavigator()

/** The props the host mounts a plugin root with (host API doc, "Bundle"): the viewer-kit declares no type for them. */
interface PluginRootProps {
  readonly appId: string
  readonly initialPath: string
}

export default function CalendarApp(_props: PluginRootProps): React.JSX.Element {
  return (
    <CalendarGate>
      <CalendarPrefsProvider>
        <CalendarNotifyProvider>
          <CalendarSectionsProvider>
            <CalendarDayProvider>
              <WeatherProvider>
                <CalendarStack />
              </WeatherProvider>
            </CalendarDayProvider>
          </CalendarSectionsProvider>
        </CalendarNotifyProvider>
      </CalendarPrefsProvider>
    </CalendarGate>
  )
}

/** The app's stack, under the providers the host's Back needs. */
function CalendarStack(): React.JSX.Element {
  const { colors } = useKitTheme()
  const navRef = useRef<NavigationContainerRefHandle | null>(null)
  useCalendarBack(() => navRef.current)
  return (
    <NavigationContainer ref={navRef}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="Calendar" component={CalendarSections} />
        <Stack.Screen name="NotifyCalendar" component={NotifyCalendarScreen} />
        <Stack.Screen name="WeatherPlaces" component={WeatherPlacesScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}
