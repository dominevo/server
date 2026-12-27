/**
 * MediaFollowedLayout — how the page of something the household follows is laid out: what it is and what
 * can be done with it, then the list of what is in it. On a computer the list stands in a card beside it.
 */
import React from 'react'
import { StyleSheet, View } from 'react-native'
import { SCREEN_GUTTER, SPACING } from '../media-tokens.js'
import { CatalogueCard } from './MediaCatalogueFrame.js'

export interface MediaFollowedLayoutProps {
  readonly framed: boolean
  readonly head: React.ReactNode
  /** `null` for a title that has none. */
  readonly list: React.ReactNode
  readonly listTitle: string
  readonly listCount: string | null
}

export function MediaFollowedLayout({
  framed,
  head,
  list,
  listTitle,
  listCount,
}: MediaFollowedLayoutProps): React.JSX.Element {
  if (!framed)
    return (
      <View style={styles.content}>
        <View style={styles.head}>{head}</View>
        {list}
      </View>
    )
  return (
    <View style={styles.columns}>
      <View style={styles.aside}>
        <CatalogueCard>
          <View style={styles.head}>{head}</View>
        </CatalogueCard>
      </View>
      {list === null ? null : (
        <CatalogueCard column title={listTitle} count={listCount}>
          {list}
        </CatalogueCard>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.lg },
  columns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING['2xl'],
    paddingHorizontal: SPACING['2xl'],
    paddingTop: SPACING.md,
  },
  aside: { width: 420 },
  head: { gap: SPACING.lg },
})
