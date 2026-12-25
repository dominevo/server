/**
 * MediaFactsBox — short facts about a title in a box: the picture, the audio, the subtitles, who
 * made it. One under the other with the name on the left, or side by side with the name above.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { MediaSkeletonText, skeletonKeys } from './MediaSkeleton.js'

export interface MediaFact {
  readonly label: string
  readonly value: string
}

export interface MediaFactsBoxProps {
  readonly facts: readonly MediaFact[]
  readonly layout: 'rows' | 'columns'
  readonly testID?: string
}

/** Nothing is drawn when nothing is known. */
export function MediaFactsBox({
  facts,
  layout,
  testID = 'media-facts',
}: MediaFactsBoxProps): React.JSX.Element | null {
  const { colors } = useKitTheme()
  if (facts.length === 0) return null
  const columns = layout === 'columns'
  return (
    <View
      testID={testID}
      style={[
        styles.box,
        columns ? styles.boxColumns : null,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      {facts.map((fact) => (
        <View key={fact.label} style={columns ? styles.column : styles.row}>
          <Text
            style={[
              styles.label,
              columns ? null : styles.rowLabel,
              { color: colors.foregroundMuted },
            ]}
          >
            {fact.label}
          </Text>
          <Text
            style={[styles.value, columns ? null : styles.rowValue, { color: colors.foreground }]}
          >
            {fact.value}
          </Text>
        </View>
      ))}
    </View>
  )
}

/** Most titles have the picture, the audio and the subtitles. */
const FACTS_SHADOW = 3

/** The box while it is not known what is in it. */
export function MediaFactsBoxSkeleton({
  layout,
}: Pick<MediaFactsBoxProps, 'layout'>): React.JSX.Element {
  const { colors } = useKitTheme()
  const columns = layout === 'columns'
  return (
    <View
      testID="media-facts-pending"
      style={[
        styles.box,
        columns ? styles.boxColumns : null,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      {skeletonKeys(FACTS_SHADOW).map((fact) => (
        <View key={fact} style={columns ? styles.column : styles.row}>
          <MediaSkeletonText style={styles.label} width={LABEL_SHADOW} />
          <MediaSkeletonText style={styles.value} width={VALUE_SHADOW} />
        </View>
      ))}
    </View>
  )
}

const LABEL_WIDTH = 84
const LABEL_SHADOW = 64
const VALUE_SHADOW = 120

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: RADIUS.lg, padding: SPACING.lg, gap: SPACING.md },
  boxColumns: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING['3xl'] },
  row: { flexDirection: 'row', gap: SPACING.md },
  column: { gap: SPACING.xs, flexShrink: 1 },
  label: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
  rowLabel: { width: LABEL_WIDTH },
  value: { fontSize: TYPOGRAPHY.size.md, lineHeight: 18 },
  rowValue: { flex: 1 },
})
