/**
 * MediaMovieCollection — on the page of a film, the others of its collection: a row of posters, each with
 * where it stands, and for an administrator the button that follows them all. Nothing is drawn for a
 * film of no collection, while it is not known, and when this film is the only one the person may see.
 */
import React, { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitIsAdmin, useKitTheme } from '@dominevo/viewer-kit'
import type { MediaCollection, MediaCollectionFollowed, MediaCollectionPart } from '@dominevo/types'
import { countsPhrases, isHeld, partNote, partPill, toAdd } from '../media-collections.js'
import { useMediaFrame } from '../media-frame.js'
import { COMPUTER_TILES, PHONE_TILES } from '../media-home.js'
import { collectionPath, moviePath } from '../media-routes.js'
import { SCREEN_GUTTER, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useCollectionWrites, useMovieCollection } from '../use-collections.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaNav } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'
import { CatalogueNotice, usePhrases } from './MediaCatalogueParts.js'
import { useAddedText, useCounted } from './MediaCollectionRow.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaPosterShelf, type ShelfItem } from './MediaPosterShelf.js'

export interface MediaMovieCollectionProps {
  readonly itemId: string
}

export function MediaMovieCollection({
  itemId,
}: MediaMovieCollectionProps): React.JSX.Element | null {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const query = useMovieCollection(itemId)
  const found = query.data
  if (found?.kind === 'read')
    return found.collection.counts.total < 2 ? null : (
      <Films itemId={itemId} collection={found.collection} />
    )
  if (found?.kind !== 'unread') return null
  return (
    <View testID="media-movie-collection-unread">
      <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
        {t('media.collection.heading', { name: found.name })}
      </Text>
      <CatalogueNotice
        testID="media-movie-collection-notice"
        text={t('media.collection.filmsUnread')}
        busy={query.isFetching}
        onRetry={() => void query.refetch()}
      />
    </View>
  )
}

interface Tile extends ShelfItem {
  readonly part: MediaCollectionPart
}

const tileOf = (part: MediaCollectionPart): Tile => ({
  id: String(part.tmdbId),
  title: part.title,
  posterPath: part.posterPath ?? part.onlinePosterUrl,
  year: part.year,
  part,
})

interface FilmsProps {
  readonly itemId: string
  readonly collection: MediaCollection
}

function Films({ itemId, collection }: FilmsProps): React.JSX.Element {
  const t = useMediaT()
  const language = useMediaLanguage()
  const nav = useMediaNav()
  const { framed } = useMediaFrame()
  const isAdmin = useKitIsAdmin()
  const say = usePhrases()
  const counted = useCounted()
  const clock = { now: Date.now(), language }
  const page = collectionPath(collection.collectionId)
  const open = ({ part }: Tile): void => {
    if (part.libraryItemId === itemId) return
    nav.open(isHeld(part) && part.libraryItemId !== null ? moviePath(part.libraryItemId) : page)
  }
  return (
    <View style={styles.block} testID="media-movie-collection">
      {/* the row runs to the edges of a phone, past the margins of the page */}
      <View style={framed ? null : styles.bleed}>
        <MediaPosterShelf
          title={t('media.collection.heading', { name: collection.name })}
          note={counted(countsPhrases(collection.counts))}
          onSeeAll={() => nav.open(page)}
          gutter={framed ? 0 : SCREEN_GUTTER}
          items={collection.parts.map(tileOf)}
          tile={(framed ? COMPUTER_TILES : PHONE_TILES).poster}
          lineOf={({ part }) => say(partNote(part, itemId, clock))}
          pillOf={({ part }) => partPill(part)}
          isWatched={({ part }) => part.state === 'watched'}
          onOpen={open}
        />
      </View>
      {isAdmin ? <Follow collection={collection} onOpen={() => nav.open(page)} /> : null}
    </View>
  )
}

interface FollowProps {
  readonly collection: MediaCollection
  readonly onOpen: () => void
}

/** Follows the whole collection at once; followed, it leads to the page where it can be stopped. */
function Follow({ collection, onOpen }: FollowProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { framed } = useMediaFrame()
  const writes = useCollectionWrites()
  const addedText = useAddedText()
  /** What was followed here just now: it can be taken back while the page is open. */
  const [added, setAdded] = useState<MediaCollectionFollowed['added'] | null>(null)
  const busy = writes.pending.has(collection.collectionId)
  const { followed } = collection
  const count = toAdd(collection)
  return (
    <View style={framed ? styles.followWide : styles.follow}>
      <MediaOutlineButton
        icon={followed ? 'check' : 'plus'}
        active={followed}
        busy={busy}
        label={t(followed ? 'media.collection.followed' : 'media.collection.follow')}
        testID="media-collection-follow"
        onPress={() => (followed ? onOpen() : writes.follow(collection, setAdded))}
      />
      {followed ? (
        added === null ? null : (
          <CatalogueNotice
            testID="media-collection-added"
            text={addedText(added)}
            actionLabel={t('media.common.undo')}
            busy={busy}
            onRetry={() => writes.unfollow(collection, () => setAdded(null))}
          />
        )
      ) : (
        <Text style={[styles.hint, { color: colors.foregroundMuted }]}>
          {count === 0
            ? t('media.collection.followHintNone')
            : t('media.collection.followHint', { count })}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: TYPOGRAPHY.weight.medium },
  block: { gap: SPACING.lg },
  bleed: { marginHorizontal: -SCREEN_GUTTER },
  follow: { gap: SPACING.md },
  followWide: { gap: SPACING.md, alignItems: 'flex-start' },
  hint: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 17 },
})
