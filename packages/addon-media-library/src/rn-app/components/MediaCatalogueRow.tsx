/**
 * MediaCatalogueRow — one title or episode of the Catalogue: a picture when the list has pictures, the
 * name, a line under it, and at its end a word on its state or a button.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { haptics, useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { MediaUrls } from '../media-urls.js'
import { MediaPoster } from './MediaPoster.js'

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
      accessibilityLabel={`${title}. ${line}`}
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

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  words: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  line: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 17 },
  busy: { opacity: FADED },
})
