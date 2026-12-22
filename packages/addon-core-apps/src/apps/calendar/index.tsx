/**
 * Entry of the Calendar rn-plugin: a month / week / agenda / day view over the hub's calendars, with an event form for a
 * session that holds `calendars.edit`. The host loads the bundle, checks `hostApi` (it must equal `hostApi` of the app's
 * entry in `src/core-apps.ts`) and mounts the default export with `{ appId, initialPath }`.
 *
 * The app owns a small native stack (the calendar, and the page of hub calendars on a phone); the host owns the top bar
 * and the system Back, which pops this stack and yields at its root. A landing target (`day:` / `event:`) arrives as the
 * `target` launch param and is read by the calendar screen.
 */
import React, { useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { EmptyState, useHostBack, useKitTheme } from '@dominevo/viewer-kit'
import { NavigationContainer, type NavigationContainerRefHandle } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { ErrorState, useKitFeature } from './kit-parts.js'
import { CalendarScreen } from './CalendarScreen.js'
import { gateView } from './calendar-gate.js'
import { CalendarsScreen } from './CalendarsScreen.js'
import { CalendarPrefsProvider } from './calendar-prefs-context.js'
import { popStack } from './calendar-back.js'
import { useCalendarText } from './use-calendar-text.js'

/** The host API this bundle is built against: equal to the `hostApi` of the calendar entry in `src/core-apps.ts`. */
export const hostApi = 24

const CALENDARS_VIEW_FEATURE = 'calendars.view'
const Stack = createNativeStackNavigator()

/** The props the host mounts a plugin root with (host API doc, "Bundle"): the viewer-kit declares no type for them. */
interface PluginRootProps {
  readonly appId: string
  readonly initialPath: string
}

/**
 * The app is for sessions that hold `calendars.view`. Until the hub says who this session is, nothing is claimed
 * (a blank page: the answer comes on its own); a read that failed is an error, never a refusal; only `denied` says
 * the app is not for this account.
 */
function CalendarGate({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  const t = useCalendarText()
  const { colors } = useKitTheme()
  const state = useKitFeature(CALENDARS_VIEW_FEATURE)
  const view = gateView(state)
  if (view === 'content') return <>{children}</>
  return (
    <View style={[styles.gate, { backgroundColor: colors.background }]}>
      {view === 'denied' ? <EmptyState icon="lock" title={t('v2.access.notForYourAccount')} /> : null}
      {view === 'error' ? <ErrorState title={t('v2.calendarApp.error.title')} body={t('v2.calendarApp.error.body')} /> : null}
    </View>
  )
}

export default function CalendarApp(_props: PluginRootProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const navRef = useRef<NavigationContainerRefHandle | null>(null)
  useHostBack(() => popStack(navRef.current))
  return (
    <CalendarGate>
      <CalendarPrefsProvider>
        <NavigationContainer ref={navRef}>
          <Stack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: colors.background } }}>
            <Stack.Screen name="Calendar" component={CalendarScreen} />
            <Stack.Screen name="Calendars" component={CalendarsScreen} />
          </Stack.Navigator>
        </NavigationContainer>
      </CalendarPrefsProvider>
    </CalendarGate>
  )
}

const styles = StyleSheet.create({
  gate: { flex: 1 },
})
