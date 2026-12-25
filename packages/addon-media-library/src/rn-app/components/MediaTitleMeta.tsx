/**
 * MediaTitleMeta — the line under a title: the year and the running time, the age rating in its
 * outline, and the genres after them. What is not known is not there.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from '../media-tokens.js'

export interface MediaTitleMetaProps {
  /** The year, the running time, the seasons: joined in this order. */
  readonly parts: readonly string[]
  /** The age rating as the source writes it; `null` when it has none. */
  readonly certification: string | null
  /** What follows the rating, joined the same way. */
  readonly after?: readonly string[]
  readonly genres?: readonly string[]
}

export function MediaTitleMeta({
  parts,
  certification,
  after = [],
  genres = [],
}: MediaTitleMetaProps): React.JSX.Element | null {
  const { colors } = useKitTheme()
  const rating = certification?.trim() ?? ''
  const tail = [...after, ...(genres.length > 0 ? [genres.join(', ')] : [])].join(' · ')
  const head = parts.join(' · ')
  if (head === '' && rating === '' && tail === '') return null
  const text = [styles.text, TABULAR, { color: colors.foregroundMuted }]
  return (
    <View style={styles.line} testID="media-title-meta">
      {head !== '' ? <Text style={text}>{head}</Text> : null}
      {rating !== '' ? (
        <View style={[styles.rating, { borderColor: colors.foregroundMuted }]}>
          <Text style={[styles.ratingText, { color: colors.foregroundMuted }]}>{rating}</Text>
        </View>
      ) : null}
      {tail !== '' ? <Text style={text}>{tail}</Text> : null}
    </View>
  )
}

/** The genres as outlined pills, on a page with room for them. */
export function MediaGenrePills({
  genres,
}: {
  readonly genres: readonly string[]
}): React.JSX.Element | null {
  const { colors } = useKitTheme()
  if (genres.length === 0) return null
  return (
    <View style={styles.pills} testID="media-genres">
      {genres.map((genre) => (
        <View key={genre} style={[styles.pill, { borderColor: colors.border }]}>
          <Text style={[styles.pillText, { color: colors.foregroundMuted }]}>{genre}</Text>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.md },
  text: { fontSize: TYPOGRAPHY.size.md, flexShrink: 1 },
  rating: { borderWidth: 1, borderRadius: RADIUS.sm, paddingHorizontal: SPACING.sm },
  ratingText: { fontSize: TYPOGRAPHY.size.xs, lineHeight: 16 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  pill: {
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
  },
  pillText: { fontSize: TYPOGRAPHY.size.sm },
})
