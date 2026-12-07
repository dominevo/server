/**
 * MediaBrowseScreen — the Series, Movies and Videos sections: the library's titles as a
 * poster grid, sorted by title as the hub lists them.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { SCREEN_GUTTER, SPACING } from './media-tokens.js'
import { MediaErrorState } from './MediaErrorState.js'
import { MEDIA_CAPSULE_FOOTPRINT } from './components/MediaCapsule.js'
import { MediaPosterGrid } from './MediaPosterGrid.js'
import { useBrowse, type BrowseKind } from './use-media.js'
import { EmptyState, SkeletonBox } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'

export interface MediaBrowseScreenProps {
  readonly kind: BrowseKind
}

const EMPTY_KEY: Readonly<Record<BrowseKind, string>> = {
  series: 'media.browse.noSeries',
  movie: 'media.browse.noMovies',
  video: 'media.browse.noVideos',
}

export function MediaBrowseScreen({ kind }: MediaBrowseScreenProps): React.JSX.Element {
  const t = useMediaT()
  const browse = useBrowse(kind)
  if (browse.isError) {
    return (
      <MediaErrorState title={t('media.browse.loadFailed')} onRetry={() => void browse.refetch()} />
    )
  }
  if (browse.isPending) {
    return (
      <View style={styles.skeletons}>
        <SkeletonBox style={styles.skeleton} />
      </View>
    )
  }
  if (browse.data.items.length === 0) {
    return <EmptyState icon="clapperboard" title={t(EMPTY_KEY[kind])} />
  }
  return (
    <MediaPosterGrid
      items={browse.data.items}
      bottomInset={MEDIA_CAPSULE_FOOTPRINT + SPACING['2xl']}
    />
  )
}

const styles = StyleSheet.create({
  skeletons: { padding: SCREEN_GUTTER },
  skeleton: { height: 220 },
})
