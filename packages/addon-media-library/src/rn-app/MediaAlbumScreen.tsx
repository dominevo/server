/**
 * MediaAlbumScreen — an album (a channel's folder): its picture, its title and how many videos it
 * holds, then the videos newest first, each with its progress. A tap plays the video in the player.
 */
import React from 'react'
import { FlatList, StyleSheet, Text, View } from 'react-native'
import { SkeletonBox, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { useBottomInset } from './media-bottom-inset.js'
import { MediaPoster } from './components/MediaPoster.js'
import { MediaErrorState } from './MediaErrorState.js'
import { EpisodeRow } from './components/MediaEpisodeRow.js'
import type { MediaItemSummary } from './media-model.js'
import { playPath } from './media-routes.js'
import { EPISODE_ROW_HEIGHT } from './media-series.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { publishedLabel } from './media-videos.js'
import { singleOutcome, watchActions } from './media-watched.js'
import { useAlbumVideos, useItem, useMediaLanguage, useMediaUrls } from './use-media.js'
import { useMediaHeader, useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'
import { useWatchMenu } from './use-watch-menu.js'

const ALBUM_POSTER = { width: 96, height: 144 } as const

export interface MediaAlbumScreenProps {
  readonly albumId: string
}

export function MediaAlbumScreen({ albumId }: MediaAlbumScreenProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const nav = useMediaNav()
  const bottomInset = useBottomInset(SPACING['3xl'])
  const urls = useMediaUrls()
  const language = useMediaLanguage()
  const album = useItem(albumId)
  const videos = useAlbumVideos(albumId)
  const watchMenu = useWatchMenu()
  useMediaHeader({ form: 'inner', title: album.data?.title ?? '' })

  const play = (video: MediaItemSummary): void => {
    haptics.tap()
    nav.open(playPath(video.id))
  }
  const openMenu = (video: MediaItemSummary): void =>
    watchMenu.open({
      title: video.title,
      actions: watchActions(video.progress?.watched === true ? 1 : 0, 1),
      run: async (watched) => singleOutcome(await watchMenu.markItem(video.id, watched)),
    })

  if (album.isError || videos.isError) {
    return (
      <View style={[styles.page, { backgroundColor: colors.background }]}>
        <MediaErrorState
          title={t('media.album.loadFailed')}
          onRetry={() => {
            void album.refetch()
            void videos.refetch()
          }}
        />
      </View>
    )
  }

  const list = videos.data
  const header = (
    <View style={styles.header}>
      <MediaPoster
        uri={urls.resolve(album.data?.posterPath ?? null)}
        headersFor={urls.headersFor}
        width={ALBUM_POSTER.width}
        height={ALBUM_POSTER.height}
      />
      <View style={styles.headerText}>
        <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={3}>
          {album.data?.title ?? ''}
        </Text>
        {list !== undefined ? (
          <Text style={[styles.meta, { color: colors.foregroundMuted }]}>
            {t('media.album.videoCount', { count: list.length })}
          </Text>
        ) : null}
      </View>
    </View>
  )
  const empty =
    list === undefined ? (
      <View style={styles.skeletons}>
        <SkeletonBox style={styles.skeleton} />
      </View>
    ) : (
      <Text style={[styles.meta, styles.emptyText, { color: colors.foregroundMuted }]}>
        {t('media.album.empty')}
      </Text>
    )

  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <FlatList
        data={list ?? []}
        keyExtractor={(video) => video.id}
        initialNumToRender={12}
        windowSize={7}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={{
          paddingBottom: bottomInset,
        }}
        renderItem={({ item: video }) => (
          <EpisodeRow
            episode={video}
            date={publishedLabel(video, language)}
            onPlay={play}
            onMenu={openMenu}
            thumb={urls.resolve(video.posterPath)}
            headersFor={urls.headersFor}
          />
        )}
      />
      {watchMenu.sheet}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    flexDirection: 'row',
    gap: SPACING.xl,
    paddingHorizontal: SCREEN_GUTTER,
    paddingVertical: SPACING.xl,
  },
  headerText: { flex: 1, gap: SPACING.sm, justifyContent: 'flex-end' },
  title: { fontSize: 22, fontWeight: TYPOGRAPHY.weight.bold },
  meta: { fontSize: TYPOGRAPHY.size.sm },
  emptyText: { paddingHorizontal: SCREEN_GUTTER },
  skeletons: { paddingHorizontal: SCREEN_GUTTER },
  skeleton: { height: EPISODE_ROW_HEIGHT },
})
