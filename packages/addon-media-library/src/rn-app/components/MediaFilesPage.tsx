/**
 * MediaFilesPage — the page of the files, the bin and the history: a scroller that is where it was
 * when the person comes back to it (or when its rows are read again), with room at its end for what
 * floats over the foot. `docked` stands under the scroller, over the foot (the selection bar).
 */
import React from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { EmptyState, useKitTheme } from '@dominevo/viewer-kit'
import { useBottomInset } from '../media-bottom-inset.js'
import { SCREEN_GUTTER, SPACING } from '../media-tokens.js'
import { useFilesAdmin } from '../use-media-files.js'
import { useKeptScroll } from '../use-kept-scroll.js'
import { useMediaHeader } from '../use-media-nav.js'
import { useMediaT } from '../use-media-t.js'

/** A row on a wide window keeps its value near its label. */
const PAGE_MAX_WIDTH = 760

export interface MediaFilesPageProps {
  readonly title: string
  readonly testID: string
  readonly docked?: React.ReactNode
  readonly children: React.ReactNode
}

export function MediaFilesPage({
  title,
  testID,
  docked,
  children,
}: MediaFilesPageProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const admin = useFilesAdmin()
  const scroll = useKeptScroll()
  const bottom = useBottomInset(SPACING['3xl'])
  useMediaHeader({ form: 'inner', title })
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]} testID={testID}>
      {/* scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area) */}
      <ScrollView
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ padding: SCREEN_GUTTER, paddingBottom: docked ? 0 : bottom }}
      >
        <View style={styles.body}>
          {admin ? children : <EmptyState icon="lock" title={t('media.files.adminOnly')} />}
        </View>
      </ScrollView>
      {admin ? docked : null}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  body: { gap: SPACING.xl, maxWidth: PAGE_MAX_WIDTH, paddingBottom: SPACING.xl },
})
