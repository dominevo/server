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

/** The slice of `media-library` answers the plugin reads (the cap's own schemas are not bundled). */
interface PosterItem {
  readonly id: string
  readonly title: string
  readonly posterPath: string | null
  readonly playable: boolean
}
interface PosterPage {
  readonly items: readonly PosterItem[]
  readonly total: number
}
interface ItemDetail {
  readonly id: string
  readonly title: string
  readonly playPath: string | null
}

const PAGE_SIZE = 60
const COLUMNS = 3

function Player({ itemId, onClose }: { readonly itemId: string; readonly onClose: () => void }): React.ReactElement {
  const t = useT()
  const theme = useKitTheme()
  const hubUrl = useHubUrl()
  const headersFor = useAuthHeaders()
  const detail = useCapQuery<ItemDetail | null>('media-library', 'getItem', { itemId })
  const playPath = detail.data?.playPath ?? null
  return (
    <View style={{ flex: 1, backgroundColor: '#000000' }}>
      <ScreenHeader title={detail.data?.title ?? ''} onBack={onClose} />
      {playPath !== null ? (
        <Video
          source={{ uri: hubUrl(playPath), headers: headersFor(hubUrl(playPath)) }}
          style={{ flex: 1, backgroundColor: '#000000' }}
          controls
          resizeMode="contain"
        />
      ) : detail.isLoading ? (
        <SkeletonBox height="100%" />
      ) : (
        <View style={{ flex: 1, backgroundColor: theme.colors['background'] }}>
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
  const movies = useCapQuery<PosterPage>('media-library', 'listMovies', { limit: PAGE_SIZE })

  if (playing !== null) return <Player itemId={playing} onClose={() => setPlaying(null)} />

  const items = (movies.data?.items ?? []).filter((item) => item.playable)
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors['background'] }}>
      <ScreenHeader title={t('media-library:apps.mediaPlugin', 'Media (plugin)')} />
      {movies.isLoading ? (
        <SkeletonBox height={240} />
      ) : items.length === 0 ? (
        <EmptyState title={t('media.empty', 'Nothing to watch yet')} />
      ) : (
        <FlatList
          data={items}
          numColumns={COLUMNS}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 8 }}
          renderItem={({ item }) => (
            <Pressable style={{ flex: 1, padding: 4 }} onPress={() => setPlaying(item.id)}>
              {item.posterPath !== null ? (
                <Image
                  source={{ uri: hubUrl(item.posterPath), headers: headersFor(hubUrl(item.posterPath)) }}
                  style={{ width: '100%', aspectRatio: 2 / 3, borderRadius: 8 }}
                  contentFit="cover"
                />
              ) : (
                <View style={{ width: '100%', aspectRatio: 2 / 3, borderRadius: 8 }} />
              )}
              <Text numberOfLines={1} style={{ color: theme.colors['text'], fontSize: 12 }}>
                {item.title}
              </Text>
            </Pressable>
          )}
        />
      )}
    </View>
  )
}
