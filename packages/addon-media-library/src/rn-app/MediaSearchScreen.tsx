/**
 * MediaSearchScreen — title search over series and movies. A query of one
 * character or more asks the hub; the previous answer stays on screen while the
 * next one loads, so typing does not flash an empty page.
 */
import { MediaErrorState } from './MediaErrorState.js'
import React, { useState } from 'react'
import { ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useBottomInset } from './media-bottom-inset.js'
import { RADIUS, SCREEN_GUTTER, SPACING } from './media-tokens.js'
import { MediaElsewhereSection } from './MediaElsewhereSection.js'
import { MediaPosterGrid } from './MediaPosterGrid.js'
import { useMediaSearch } from './use-media.js'
import { EmptyState, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'
import { useMediaHeader } from './use-media-nav.js'

export function MediaSearchScreen(): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const bottomInset = useBottomInset(SPACING['2xl'])
  useMediaHeader({ form: 'inner', title: t('media.search.title') })
  const [query, setQuery] = useState('')
  const results = useMediaSearch(query)
  const asked = query.trim().length > 0
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={styles.inputRow}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('media.search.placeholder')}
          placeholderTextColor={colors.foregroundSubtle}
          accessibilityLabel={t('media.search.placeholder')}
          autoFocus
          autoCorrect={false}
          returnKeyType="search"
          style={[
            styles.input,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              color: colors.foreground,
            },
          ]}
        />
      </View>
      {!asked ? (
        <EmptyState icon="search" title={t('media.search.hint')} />
      ) : results.isError ? (
        <MediaErrorState title={t('media.search.failed')} onRetry={() => void results.refetch()} />
      ) : results.data === undefined ? null : results.data.length === 0 ? (
        // scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area)
        <ScrollView
          contentContainerStyle={{
            paddingBottom: bottomInset,
          }}
        >
          <EmptyState icon="search" title={t('media.search.none', { query: query.trim() })} />
          <MediaElsewhereSection query={query} />
        </ScrollView>
      ) : (
        <MediaPosterGrid
          items={results.data}
          bottomInset={SPACING['2xl']}
          footer={<MediaElsewhereSection query={query} />}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  inputRow: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.md },
  input: {
    height: 44,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.xl,
    fontSize: 16,
  },
})
