/**
 * MediaPluginApp — the root of the media library's native plugin. It owns a native stack (Browse
 * with the capsule, series and movie pages, the player, search, settings); the host owns the top bar
 * and the system Back, which pops this stack and yields at its root.
 */
import React, { useMemo, useRef } from 'react'
import {
  NavigationContainer,
  type NavigationContainerRefHandle,
  type NavigationRouteState,
} from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { useHostBack, useKitTheme } from '@dominevo/viewer-kit'
import type { PluginRootProps } from '@dominevo/viewer-kit'
import { MediaBrowseRoot, type MediaBrowseRootProps } from './MediaBrowseRoot.js'
import { MediaMovieScreen } from './MediaMovieScreen.js'
import { MediaPlayerScreen } from './MediaPlayerScreen.js'
import { MediaSearchScreen } from './MediaSearchScreen.js'
import { MediaSeriesScreen } from './MediaSeriesScreen.js'
import { MediaSettingsScreen } from './MediaSettingsScreen.js'
import {
  parseMediaPath,
  type ItemParams,
  type NoParams,
  type SeriesParams,
} from './media-routes.js'

const Stack = createNativeStackNavigator()

interface RouteProps<TParams> {
  readonly route: { readonly name: string; readonly params: TParams }
}

function SeriesRoute({ route }: RouteProps<SeriesParams>): React.JSX.Element {
  const { id, season } = route.params
  return <MediaSeriesScreen seriesId={id} season={season === 0 ? null : season} />
}

function MovieRoute({ route }: RouteProps<ItemParams>): React.JSX.Element {
  return <MediaMovieScreen movieId={route.params.id} />
}

/** Keyed by the item so each episode gets a fresh player (no state carried from the previous one). */
function PlayRoute({ route }: RouteProps<ItemParams>): React.JSX.Element {
  return <MediaPlayerScreen key={route.params.id} itemId={route.params.id} />
}

function SearchRoute(_props: RouteProps<NoParams>): React.JSX.Element {
  return <MediaSearchScreen />
}

function SettingsRoute(_props: RouteProps<NoParams>): React.JSX.Element {
  return <MediaSettingsScreen />
}

const HOME_PARAMS: MediaBrowseRootProps['route']['params'] = { section: 'home' }

/** The stack state a deep link opens on: Home underneath, so Back from a deep link lands on Home. */
export function initialStateFor(path: string): NavigationRouteState {
  const target = parseMediaPath(path)
  const home = { name: 'Browse', params: HOME_PARAMS }
  if (target === null || (target.name === 'Browse' && target.params.section === 'home')) {
    return { index: 0, routes: [home] }
  }
  if (target.name === 'Browse') {
    return { index: 0, routes: [{ name: target.name, params: target.params }] }
  }
  return { index: 1, routes: [home, { name: target.name, params: target.params }] }
}

export function MediaPluginApp({ initialPath }: PluginRootProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const navRef = useRef<NavigationContainerRefHandle | null>(null)
  // read at mount only: the host never changes a running plugin's path
  const initialState = useMemo(() => initialStateFor(initialPath), [])
  useHostBack(() => {
    const nav = navRef.current
    if (nav === null || !nav.isReady() || !nav.canGoBack()) return false
    nav.goBack()
    return true
  })
  return (
    <NavigationContainer ref={navRef} initialState={initialState}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="Browse" component={MediaBrowseRoot} initialParams={HOME_PARAMS} />
        <Stack.Screen name="Series" component={SeriesRoute} />
        <Stack.Screen name="Movie" component={MovieRoute} />
        <Stack.Screen name="Play" component={PlayRoute} options={{ animation: 'fade' }} />
        <Stack.Screen name="Search" component={SearchRoute} />
        <Stack.Screen name="Settings" component={SettingsRoute} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}
