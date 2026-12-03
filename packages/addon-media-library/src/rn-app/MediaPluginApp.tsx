import React, { useState } from 'react'
import { FlatList, Pressable, Text, View } from 'react-native'
import { Image } from 'expo-image'
import Video from 'react-native-video'
import {
  EmptyState,
  ScreenHeader,
  SkeletonBox,
  useAuthHeaders,
  useCapQuery,
  useHubUrl,
  useKitTheme,
  useT,
  type PluginRootProps,
} from '@dominevo/viewer-kit'

/** The tRPC router key of the `media-library` cap (`kebabToCamel`): viewer-kit indexes the client by it, so the kebab name is "No procedure found". */
const MEDIA_LIBRARY_ROUTER = 'mediaLibrary'

/** The slice of `media-library` answers the plugin reads (the cap's own schemas are not bundled). */
interface PosterItem {
  readonly id: string
  readonly title: string
  readonly posterPath: string | null
  readonly playable: boolean
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}
function isPosterItem(value: unknown): value is PosterItem {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['title'] === 'string' &&
    typeof value['playable'] === 'boolean'
  )
}
/** The hub answers `null` when the cap is absent: that and a malformed answer read as no items. */
function readPosterItems(data: unknown): readonly PosterItem[] {
  const items = isRecord(data) ? data['items'] : null
  return Array.isArray(items) ? items.filter(isPosterItem) : []
}
function readPlayPath(data: unknown): { readonly title: string; readonly playPath: string | null } {
  if (!isRecord(data)) return { title: '', playPath: null }
  const { title, playPath } = data
  return {
    title: typeof title === 'string' ? title : '',
    playPath: typeof playPath === 'string' ? playPath : null,
  }
}

const PAGE_SIZE = 60
const COLUMNS = 3

function Player({
  itemId,
  onClose,
}: {
  readonly itemId: string
  readonly onClose: () => void
}): React.ReactElement {
  const t = useT()
  const theme = useKitTheme()
  const hubUrl = useHubUrl()
  const headersFor = useAuthHeaders()
  const detail = useCapQuery(MEDIA_LIBRARY_ROUTER, 'getItem', { itemId })
  const { title, playPath } = readPlayPath(detail.data)
  return (
    <View style={{ flex: 1, backgroundColor: '#000000' }}>
      <ScreenHeader title={title} onBack={onClose} />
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

  if (playing !== null) return <Player itemId={playing} onClose={() => setPlaying(null)} />

  const items = readPosterItems(movies.data).filter((item) => item.playable)
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <ScreenHeader title={t('mediaLibrary.apps.mediaPlugin', 'Media (plugin)')} />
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
