/**
 * MediaCatalogueRow — one title or episode of the Catalogue: a picture when the list has pictures, the
 * name, a line under it, and at its end a word on its state or a button.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { haptics, useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { MediaUrls } from '../media-urls.js'
import { MediaPoster } from './MediaPoster.js'
import { MediaSkeleton, MediaSkeletonText } from './MediaSkeleton.js'

const POSTER_WIDTH = 44
const POSTER_HEIGHT = 66
const FADED = 0.45

export interface MediaCatalogueRowProps {
  readonly title: string
  readonly line: string
  /** Absent for a list without pictures; `uri: null` draws the placeholder. */
  readonly poster?: { readonly uri: string | null; readonly headersFor: MediaUrls['headersFor'] }
  /** The first row of a list has no line above it. */
  readonly first?: boolean
  /** Something is being written about it: faded, and not pressable. */
  readonly busy?: boolean
  readonly end?: React.ReactNode
  /** What `end` says, in words: a row that is pressed is read as one, and `end` with it. */
  readonly endLabel?: string
  readonly onPress?: () => void
  readonly testID?: string
}

export function MediaCatalogueRow({
  title,
  line,
  poster,
  first = false,
  busy = false,
  end,
  endLabel,
  onPress,
  testID,
}: MediaCatalogueRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const edge = first ? null : { borderTopWidth: 1, borderTopColor: colors.border }
  const body = (
    <>
      {poster === undefined ? null : (
        <MediaPoster
          uri={poster.uri}
          headersFor={poster.headersFor}
          width={POSTER_WIDTH}
          height={POSTER_HEIGHT}
        />
      )}
      <View style={styles.words}>
        <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={3}>
          {title}
        </Text>
        <Text style={[styles.line, { color: colors.foregroundMuted }]} numberOfLines={3}>
          {line}
        </Text>
      </View>
      {/* the kit's pill keeps to the top of a row: in a box of its own it is centred */}
      {end === undefined ? null : <View>{end}</View>}
    </>
  )
  const style = [styles.row, edge, busy ? styles.busy : null]
  if (onPress === undefined)
    return (
      <View style={style} testID={testID}>
        {body}
      </View>
    )
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, line, ...(endLabel === undefined ? [] : [endLabel])].join('. ')}
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      testID={testID}
      style={style}
      onPress={() => {
        haptics.tap()
        onPress()
      }}
    >
      {body}
    </Pressable>
  )
}

/** How high a row is, near enough to count how many fill a page. */
export const CATALOGUE_ROW_HEIGHT = { poster: POSTER_HEIGHT + 2 * SPACING.md, plain: 54 } as const

export interface MediaCatalogueRowSkeletonProps {
  /** The rows of the list have a picture. */
  readonly poster: boolean
  readonly first: boolean
}

/** A row on its way. */
export function MediaCatalogueRowSkeleton({
  poster,
  first,
}: MediaCatalogueRowSkeletonProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      style={[styles.row, first ? null : { borderTopWidth: 1, borderTopColor: colors.border }]}
      testID="media-catalogue-row-pending"
    >
      {poster ? <MediaSkeleton style={styles.poster} /> : null}
      <View style={styles.words}>
        <MediaSkeletonText style={styles.title} width="60%" />
        <MediaSkeletonText style={styles.line} width="40%" />
      </View>
      <MediaSkeleton style={styles.pill} />
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  poster: { width: POSTER_WIDTH, height: POSTER_HEIGHT },
  pill: { width: 64, height: 18, borderRadius: RADIUS.sm },
  words: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  line: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 17 },
  busy: { opacity: FADED },
})
