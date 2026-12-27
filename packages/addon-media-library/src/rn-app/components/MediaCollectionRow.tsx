/**
 * MediaCollectionRow — the rows a collection of films makes: the collection itself in the Catalogue, and
 * each of its films on its own page, with the words both are said in.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import type { MediaCollection, MediaCollectionFollowed, MediaCollectionPart } from '@dominevo/types'
import type { Clock, Phrase } from '../media-catalogue.js'
import {
  addedPhrases,
  collectionPill,
  countsPhrases,
  isHeld,
  partLine,
  partPill,
} from '../media-collections.js'
import { collectionPath, moviePath } from '../media-routes.js'
import { SPACING } from '../media-tokens.js'
import { useMediaUrls } from '../use-media.js'
import { useMediaNav } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'
import { CataloguePill, usePhrases } from './MediaCatalogueParts.js'
import { MediaCatalogueRow } from './MediaCatalogueRow.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'

/** The pieces of an enumeration: "3 of 7 in the library, 1 coming". */
export function useCounted(): (phrases: readonly Phrase[]) => string {
  const t = useMediaT()
  return (phrases) => phrases.map(({ key, values }) => t(key, values)).join(', ')
}

/** What following it just did, in a sentence. */
export function useAddedText(): (added: MediaCollectionFollowed['added']) => string {
  const t = useMediaT()
  const counted = useCounted()
  return (added) =>
    added.total === 0
      ? t('media.collection.addedNone')
      : t('media.collection.added', { count: added.total, films: counted(addedPhrases(added)) })
}

/** A picture of the collection: its own, or its first film's. */
export const collectionPoster = ({ onlinePosterUrl, parts }: MediaCollection): string | null =>
  onlinePosterUrl ?? parts[0]?.posterPath ?? parts[0]?.onlinePosterUrl ?? null

export interface MediaCollectionRowProps {
  readonly collection: MediaCollection
  readonly first: boolean
  readonly busy: boolean
}

/** A followed collection among the followed titles, in place of its films. */
export function MediaCollectionRow({
  collection,
  first,
  busy,
}: MediaCollectionRowProps): React.JSX.Element {
  const t = useMediaT()
  const urls = useMediaUrls()
  const nav = useMediaNav()
  const counted = useCounted()
  const pill = collectionPill(collection)
  return (
    <MediaCatalogueRow
      testID={`media-followed-collection-${collection.collectionId}`}
      first={first}
      title={collection.name}
      line={`${t('media.collection.kind')} · ${counted(countsPhrases(collection.counts))}`}
      poster={{ uri: urls.resolve(collectionPoster(collection)), headersFor: urls.headersFor }}
      busy={busy}
      end={<CataloguePill pill={pill} />}
      endLabel={t(pill.key, pill.values)}
      onPress={() => nav.open(collectionPath(collection.collectionId))}
    />
  )
}

export interface MediaPartRowProps {
  readonly part: MediaCollectionPart
  readonly clock: Clock
  readonly first: boolean
  readonly busy: boolean
  /** Absent where it cannot be followed or stopped by itself. */
  readonly onFollow?: () => void
  readonly onUnfollow?: () => void
}

/** One film of a collection. In the library it opens its page; else it can be stopped or followed. */
export function MediaPartRow({
  part,
  clock,
  first,
  busy,
  onFollow,
  onUnfollow,
}: MediaPartRowProps): React.JSX.Element {
  const t = useMediaT()
  const urls = useMediaUrls()
  const nav = useMediaNav()
  const say = usePhrases()
  const pill = partPill(part)
  const itemId = isHeld(part) ? part.libraryItemId : null
  const act = part.followId === null ? onFollow : onUnfollow
  const isFollowed = part.followId !== null
  return (
    <MediaCatalogueRow
      testID={`media-part-${part.tmdbId}`}
      first={first}
      title={part.title}
      line={say(partLine(part, clock))}
      poster={{
        uri: urls.resolve(part.posterPath ?? part.onlinePosterUrl),
        headersFor: urls.headersFor,
      }}
      end={
        <View style={styles.end}>
          <View style={styles.pill}>
            <CataloguePill pill={pill} />
          </View>
          {itemId !== null || act === undefined ? null : (
            <MediaOutlineButton
              compact
              {...(isFollowed ? {} : { icon: 'plus' })}
              label={t(isFollowed ? 'media.collection.stop' : 'media.catalogue.follow')}
              spokenLabel={t(
                isFollowed ? 'media.collection.stopFilm' : 'media.collection.followFilm',
                { title: part.title },
              )}
              busy={busy}
              testID={`media-part-${isFollowed ? 'stop' : 'follow'}-${part.tmdbId}`}
              onPress={act}
            />
          )}
        </View>
      }
      endLabel={t(pill.key, pill.values)}
      {...(itemId === null ? {} : { onPress: () => nav.open(moviePath(itemId)) })}
    />
  )
}

const styles = StyleSheet.create({
  end: { alignItems: 'flex-end', gap: SPACING.md },
  // the kit's pill starts at the left of its box; in a row of its own it ends with the button
  pill: { flexDirection: 'row' },
})
