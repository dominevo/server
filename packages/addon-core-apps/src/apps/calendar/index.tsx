/**
 * Entry of the Calendar rn-plugin: a month / week / agenda / day view over the hub's calendars, with an event form for a
 * session that holds `calendars.edit`. The host loads the bundle, checks `hostApi` (it must equal `hostApi` of the app's
 * entry in `src/core-apps.ts`) and mounts the default export with `{ appId, initialPath }`.
 *
 * The app owns a small native stack (the calendar, the page of hub calendars on a phone, the person's notifications and
 * the page of one calendar's reminders); the host owns the top bar
 * and the system Back, which pops this stack and yields at its root. A landing target (`day:` / `event:`) arrives as the
 * `target` launch param and is read by the calendar screen.
 */
import React, { useRef } from 'react'
import { useHostBack, useKitTheme } from '@dominevo/viewer-kit'
import { NavigationContainer, type NavigationContainerRefHandle } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { CalendarGate } from './CalendarGate.js'
import { CalendarScreen } from './CalendarScreen.js'
import { CalendarsScreen } from './CalendarsScreen.js'
import { NotificationsScreen } from './NotificationsScreen.js'
import { NotifyCalendarScreen } from './NotifyCalendarScreen.js'
import { CalendarNotifyProvider } from './calendar-notify-context.js'
import { CalendarPrefsProvider } from './calendar-prefs-context.js'
import { popStack } from './calendar-back.js'

/** The host API this bundle is built against: equal to the `hostApi` of the calendar entry in `src/core-apps.ts`. */
export const hostApi = 25

const Stack = createNativeStackNavigator()

/** The props the host mounts a plugin root with (host API doc, "Bundle"): the viewer-kit declares no type for them. */
interface PluginRootProps {
  readonly appId: string
  readonly initialPath: string
}

export default function CalendarApp(_props: PluginRootProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const navRef = useRef<NavigationContainerRefHandle | null>(null)
  useHostBack(() => popStack(navRef.current))
  return (
    <CalendarGate>
      <CalendarPrefsProvider>
        <CalendarNotifyProvider>
          <NavigationContainer ref={navRef}>
            <Stack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: colors.background } }}>
              <Stack.Screen name="Calendar" component={CalendarScreen} />
              <Stack.Screen name="Calendars" component={CalendarsScreen} />
              <Stack.Screen name="Notifications" component={NotificationsScreen} />
              <Stack.Screen name="NotifyCalendar" component={NotifyCalendarScreen} />
            </Stack.Navigator>
          </NavigationContainer>
        </CalendarNotifyProvider>
      </CalendarPrefsProvider>
    </CalendarGate>
  )
}
