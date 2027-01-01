/**
 * MediaPluginApp — the root of the media library's native plugin. It owns a native stack (Browse
 * with the kit's section bar, series and movie pages, the player, the remote of a playback on a TV,
 * search, settings); the host owns the top bar
 * and the system Back, which pops this stack and yields at its root.
 */
import React, { useMemo, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { NavigationContainer, type NavigationContainerRefHandle } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { useHostBack, useKitTheme } from '@dominevo/viewer-kit'
import { MediaAlbumScreen } from './MediaAlbumScreen.js'
import { MediaBrowseRoot } from './MediaBrowseRoot.js'
import { MediaCastBar } from './MediaCastBar.js'
import { MediaCastRemoteScreen } from './MediaCastRemoteScreen.js'
import { MediaCollectionScreen } from './MediaCollectionScreen.js'
import { MediaBinScreen } from './MediaBinScreen.js'
import { MediaFileHistoryScreen } from './MediaFileHistoryScreen.js'
import { MediaFolderPreviewScreen } from './MediaFolderPreviewScreen.js'
import { MediaFolderScreen } from './MediaFolderScreen.js'
import { MediaFilesScreen } from './MediaFilesScreen.js'
import { MediaSeasonFilesScreen } from './MediaSeasonFilesScreen.js'
import { MediaFollowedScreen } from './MediaFollowedScreen.js'
import { MediaListScreen } from './MediaListScreen.js'
import { MediaMovieScreen } from './MediaMovieScreen.js'
import { MediaPlayerScreen } from './MediaPlayerScreen.js'
import { MediaPersonScreen } from './MediaPersonScreen.js'
import { MediaSearchScreen } from './MediaSearchScreen.js'
import { MediaSeriesScreen } from './MediaSeriesScreen.js'
import { MediaSettingsScreen } from './MediaSettingsScreen.js'
import { MediaSettingsPageScreen } from './MediaSettingsPageScreen.js'
import { MediaSettingsSourcesScreen } from './MediaSettingsSourcesScreen.js'
import { MediaSettingsSourceScreen } from './MediaSettingsSourceScreen.js'
import { MediaSubtitleLookScreen } from './MediaSubtitleLookScreen.js'
import { popStack, popToRoot } from './media-back.js'
import { MediaFrameProvider } from './media-frame.js'
import {
  MEDIA_SETTINGS,
  initialStateFor,
  landingPath,
  linkedSection,
  openingSection,
  parseMediaPath,
  type BrowseParams,
  type CollectionParams,
  type FollowedParams,
  type ItemParams,
  type MediaListParams,
  type NoParams,
  type SettingsParams,
  type SettingsPageParams,
  type SettingsSourceParams,
  type PersonParams,
  type PlayParams,
  type FolderPreviewParams,
  type SeasonFilesParams,
  type SeriesParams,
} from './media-routes.js'

const Stack = createNativeStackNavigator()

/**
 * The pages with a bar to drag. From iOS 26 the back swipe can begin anywhere on a page and takes
 * the finger from the bar, so it is off here: the player's own Back and the shell's bar leave them;
 * the subtitle look has its header's.
 */
const DRAG_PAGE = { gestureEnabled: false } as const

interface RouteProps<TParams> {
  readonly route: { readonly name: string; readonly params: TParams }
}

/** A page with the "Playing on <TV>" bar over its foot (the series and movie pages place their own). */
function withCastBar(screen: React.JSX.Element): React.JSX.Element {
  return (
    <View style={styles.fill}>
      {screen}
      <MediaCastBar />
    </View>
  )
}

function SeriesRoute({ route }: RouteProps<SeriesParams>): React.JSX.Element {
  const { id, season, episode } = route.params
  return <MediaSeriesScreen seriesId={id} season={season} episodeId={episode ?? null} />
}

function AlbumRoute({ route }: RouteProps<ItemParams>): React.JSX.Element {
  return withCastBar(<MediaAlbumScreen albumId={route.params.id} />)
}

function MovieRoute({ route }: RouteProps<ItemParams>): React.JSX.Element {
  return <MediaMovieScreen movieId={route.params.id} />
}

/** Keyed by the item so each episode gets a fresh player (no state carried from the previous one). */
function PlayRoute({ route }: RouteProps<PlayParams>): React.JSX.Element {
  return (
    <MediaPlayerScreen
      key={route.params.id}
      itemId={route.params.id}
      startAtMs={route.params.at ?? null}
    />
  )
}

/** Keyed by the playback: the next episode on the TV is a new one. */
function CastRoute({ route }: RouteProps<ItemParams>): React.JSX.Element {
  return <MediaCastRemoteScreen key={route.params.id} sessionId={route.params.id} />
}

function SearchRoute(_props: RouteProps<NoParams>): React.JSX.Element {
  return withCastBar(<MediaSearchScreen />)
}

function PersonRoute({ route }: RouteProps<PersonParams>): React.JSX.Element {
  return withCastBar(<MediaPersonScreen personId={route.params.id} />)
}

function FollowedRoute({ route }: RouteProps<FollowedParams>): React.JSX.Element {
  return withCastBar(<MediaFollowedScreen {...route.params} />)
}

function CollectionRoute({ route }: RouteProps<CollectionParams>): React.JSX.Element {
  return withCastBar(<MediaCollectionScreen {...route.params} />)
}

function ListRoute({ route }: RouteProps<MediaListParams>): React.JSX.Element {
  const { id, genre } = route.params
  return withCastBar(<MediaListScreen list={id} {...(genre !== undefined ? { genre } : {})} />)
}

function FilesRoute({ route }: RouteProps<ItemParams>): React.JSX.Element {
  return withCastBar(<MediaFilesScreen itemId={route.params.id} />)
}

function SeasonFilesRoute({ route }: RouteProps<SeasonFilesParams>): React.JSX.Element {
  return withCastBar(
    <MediaSeasonFilesScreen itemId={route.params.id} season={route.params.season} />,
  )
}

function FileHistoryRoute({ route }: RouteProps<ItemParams>): React.JSX.Element {
  return withCastBar(<MediaFileHistoryScreen itemId={route.params.id} />)
}

function FolderRoute({ route }: RouteProps<ItemParams>): React.JSX.Element {
  return withCastBar(<MediaFolderScreen itemId={route.params.id} />)
}

function FolderPreviewRoute({ route }: RouteProps<FolderPreviewParams>): React.JSX.Element {
  return withCastBar(<MediaFolderPreviewScreen {...route.params} />)
}

function BinRoute(_props: RouteProps<NoParams>): React.JSX.Element {
  return withCastBar(<MediaBinScreen />)
}

function SettingsRoute({ route }: RouteProps<SettingsParams>): React.JSX.Element {
  return withCastBar(<MediaSettingsScreen {...route.params} />)
}

function SettingsPageRoute({ route }: RouteProps<SettingsPageParams>): React.JSX.Element {
  return withCastBar(<MediaSettingsPageScreen page={route.params.page} />)
}

function SettingsSourcesRoute(_props: RouteProps<NoParams>): React.JSX.Element {
  return withCastBar(<MediaSettingsSourcesScreen />)
}

function SettingsSourceRoute({ route }: RouteProps<SettingsSourceParams>): React.JSX.Element {
  return withCastBar(<MediaSettingsSourceScreen source={route.params.source} />)
}

function SubtitleLookRoute(_props: RouteProps<NoParams>): React.JSX.Element {
  return withCastBar(<MediaSubtitleLookScreen />)
}

const HOME_PARAMS: BrowseParams = { section: 'home' }

/** The props the host mounts a plugin root with (host API doc, "Bundle"): the viewer-kit declares no type for them. */
interface PluginRootProps {
  readonly appId: string
  readonly initialPath: string
}

export function MediaPluginApp({ initialPath: opened }: PluginRootProps): React.JSX.Element {
  const initialPath = landingPath(opened)
  const { colors } = useKitTheme()
  const navRef = useRef<NavigationContainerRefHandle | null>(null)
  // read at mount only: the host never changes a running plugin's path
  const initialState = useMemo(() => initialStateFor(initialPath), [])
  useHostBack(() => popStack(navRef.current))
  const openSettings = (): void => {
    const route = parseMediaPath(MEDIA_SETTINGS)
    if (route !== null) navRef.current?.navigate(route.name, route.params)
  }
  return (
    <MediaFrameProvider
      initial={openingSection(initialPath)}
      linked={linkedSection(initialPath)}
      onRoot={() => popToRoot(navRef.current)}
      onSettings={openSettings}
    >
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
          <Stack.Screen name="Album" component={AlbumRoute} />
          <Stack.Screen name="Movie" component={MovieRoute} />
          <Stack.Screen
            name="Play"
            component={PlayRoute}
            options={{ ...DRAG_PAGE, animation: 'fade' }}
          />
          <Stack.Screen name="Cast" component={CastRoute} options={DRAG_PAGE} />
          <Stack.Screen name="Files" component={FilesRoute} />
          <Stack.Screen name="SeasonFiles" component={SeasonFilesRoute} />
          <Stack.Screen name="FileHistory" component={FileHistoryRoute} />
          <Stack.Screen name="Folder" component={FolderRoute} />
          <Stack.Screen name="FolderPreview" component={FolderPreviewRoute} />
          <Stack.Screen name="Bin" component={BinRoute} />
          <Stack.Screen name="Search" component={SearchRoute} />
          <Stack.Screen name="Person" component={PersonRoute} />
          <Stack.Screen name="Followed" component={FollowedRoute} />
          <Stack.Screen name="Collection" component={CollectionRoute} />
          <Stack.Screen name="List" component={ListRoute} />
          <Stack.Screen name="Settings" component={SettingsRoute} />
          <Stack.Screen name="SettingsPage" component={SettingsPageRoute} />
          <Stack.Screen name="SettingsSources" component={SettingsSourcesRoute} />
          <Stack.Screen name="SettingsSource" component={SettingsSourceRoute} />
          {/* a finger drags its sliders: the back swipe would take it */}
          <Stack.Screen name="SubtitleLook" component={SubtitleLookRoute} options={DRAG_PAGE} />
        </Stack.Navigator>
      </NavigationContainer>
    </MediaFrameProvider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
})
