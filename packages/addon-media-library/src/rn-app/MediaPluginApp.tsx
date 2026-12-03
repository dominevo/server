import React, { useState } from 'react'
import { FlatList, Pressable, Text, View } from 'react-native'
import { Image } from 'expo-image'
import Video from 'react-native-video'
import {
  EmptyState,
  SkeletonBox,
  useAuthHeaders,
  useCapQuery,
  useHubUrl,
  useKitTheme,
  useT,
  type PluginRootProps,
} from '@dominevo/viewer-kit'
import * as ViewerKit from '@dominevo/viewer-kit'

/**
 * `useHostBack` exists from viewer 0.1.37; an older host's kit has no such export, so it is read off
 * the module object at call time and falls back to a no-op there (the bundle must still evaluate).
 */
function noHostBack(_handler: () => boolean): void {}
const useHostBack = ViewerKit.useHostBack ?? noHostBack

/** The tRPC router key of the `media-library` cap (typed by `PluginCaps`: the kebab name does not compile). */
const MEDIA_LIBRARY_ROUTER = 'mediaLibrary'

const PAGE_SIZE = 60
const COLUMNS = 3

function Player({ itemId }: { readonly itemId: string }): React.ReactElement {
  const t = useT()
  const theme = useKitTheme()
  const hubUrl = useHubUrl()
  const headersFor = useAuthHeaders()
  const detail = useCapQuery(MEDIA_LIBRARY_ROUTER, 'getItem', { itemId })
  const playPath = detail.data?.playPath ?? null
  return (
    <View style={{ flex: 1, backgroundColor: '#000000' }}>
      {playPath !== null ? (
        <Video
          source={{ uri: hubUrl(playPath), headers: headersFor(hubUrl(playPath)) }}
          style={{ flex: 1, backgroundColor: '#000000' }}
          controls
          resizeMode="contain"
        />
      ) : detail.isLoading ? (
        <SkeletonBox style={{ flex: 1 }} />
      ) : (
        <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
          <EmptyState title={t('media.player.failed', 'This cannot be played')} />
        </View>
      )}
    </View>
  )
}

export function MediaPluginApp(_props: PluginRootProps): React.ReactElement {
  const t = useT()
  const theme = useKitTheme()
  const hubUrl = useHubUrl()
  const headersFor = useAuthHeaders()
  const [playing, setPlaying] = useState<string | null>(null)
  const movies = useCapQuery(MEDIA_LIBRARY_ROUTER, 'listMovies', { limit: PAGE_SIZE })

  // The host strip's Back closes the player first; with the list showing, the host leaves the app.
  useHostBack(() => {
    if (playing === null) return false
    setPlaying(null)
    return true
  })

  if (playing !== null) return <Player itemId={playing} />

  const items = (movies.data?.items ?? []).filter((item) => item.playable)
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      {movies.isLoading ? (
        <SkeletonBox style={{ height: 240 }} />
      ) : movies.isError ? (
        <EmptyState
          tone="danger"
          title={t('media.loadFailed', 'Could not load the library')}
          body={movies.error?.message}
        />
      ) : items.length === 0 ? (
        <EmptyState title={t('media.empty', 'Nothing to watch yet')} />
      ) : (
        <FlatList
          data={items}
          numColumns={COLUMNS}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: theme.spacing.md }}
          renderItem={({ item }) => (
            <Pressable
              style={{ flex: 1, padding: theme.spacing.sm }}
              onPress={() => setPlaying(item.id)}
            >
              {item.posterPath !== null ? (
                <Image
                  source={{
                    uri: hubUrl(item.posterPath),
                    headers: headersFor(hubUrl(item.posterPath)),
                  }}
                  style={{ width: '100%', aspectRatio: 2 / 3, borderRadius: theme.radius.lg }}
                  contentFit="cover"
                />
              ) : (
                <View
                  style={{ width: '100%', aspectRatio: 2 / 3, borderRadius: theme.radius.lg }}
                />
              )}
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foreground, fontSize: theme.typography.size.sm }}
              >
                {item.title}
              </Text>
            </Pressable>
          )}
        />
      )}
    </View>
  )
}
