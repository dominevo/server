/**
 * MediaSearchScreen — search over the library: titles, the people of their cast and crew, and
 * single episodes, in groups. The text asks the hub once it has been still for a moment; the
 * previous answer stays on screen while the next one loads, so typing does not flash an empty
 * page. A group shows its first hits and offers the rest: everything the hub answers, after a tap.
 */
import { MediaErrorState } from './MediaErrorState.js'
import React, { useState } from 'react'
import { ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useBottomInset } from './media-bottom-inset.js'
import { RADIUS, SCREEN_GUTTER, SPACING, TYPOGRAPHY } from './media-tokens.js'
import { MediaElsewhereSection } from './MediaElsewhereSection.js'
import { MediaPosterGrid, MediaPosterGridSkeleton } from './MediaPosterGrid.js'
import { MediaSkeletonText } from './components/MediaSkeleton.js'
import {
  SEARCH_ALL_SIZE,
  SEARCH_QUERY_MAX,
  resultCount,
  type SearchGroup,
  type SearchResults,
} from './media-browse.js'
import { MediaSearchGroups, SearchHeading, type SearchGroupView } from './MediaSearchGroups.js'
import { hiddenLine, isUnreadableLimit } from './media-age.js'
import { useMyAge } from './use-age-limits.js'
import { useLibrarySearch } from './use-media-browse.js'
import { useDebounced } from './use-debounced.js'
import { EmptyState, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from './use-media-t.js'
import { useMediaHeader } from './use-media-nav.js'

/** How long the text must be still before the hub is asked: a word typed is one question, not one per letter. */
const SEARCH_DEBOUNCE_MS = 250

const GROUPS = ['titles', 'people', 'episodes'] as const
type GroupName = (typeof GROUPS)[number]

/** The groups a person opened whole, for the text they opened them under. */
interface OpenedGroups {
  readonly query: string
  readonly groups: readonly GroupName[]
}

export function MediaSearchScreen(): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const bottomInset = useBottomInset(SPACING['2xl'])
  useMediaHeader({ form: 'inner', title: t('media.search.title') })
  const [text, setText] = useState('')
  const query = useDebounced(text, SEARCH_DEBOUNCE_MS).trim()
  const [opened, setOpened] = useState<OpenedGroups>({ query: '', groups: [] })
  // Opening a group belongs to the text it was opened under: another text starts short again.
  const open = opened.query === query ? opened.groups : []
  const results = useLibrarySearch(query)
  const whole = useLibrarySearch(query, SEARCH_ALL_SIZE, open.length > 0)
  const asked = query.length > 0
  const hidden = hiddenLine(t, useMyAge().mine)
  const all = whole.data !== undefined && !whole.isPlaceholderData ? whole.data : null
  const view = <T,>(
    name: GroupName,
    pick: (from: SearchResults) => SearchGroup<T>,
    short: SearchResults,
  ): SearchGroupView<T> => {
    const wanted = open.includes(name)
    const showAll = (): void => {
      if (wanted) void whole.refetch()
      else setOpened({ query, groups: [...open, name] })
    }
    if (wanted && all !== null) return { ...pick(all), state: 'all', onShowAll: showAll }
    return {
      ...pick(short),
      state: !wanted ? 'short' : whole.isError ? 'failed' : 'loading',
      onShowAll: showAll,
    }
  }
  const short = results.data
  const titles = short === undefined ? null : view('titles', (from) => from.titles, short)
  return (
    <View style={[styles.page, { backgroundColor: colors.background }]}>
      <View style={styles.inputRow}>
        <TextInput
          value={text}
          onChangeText={setText}
          maxLength={SEARCH_QUERY_MAX}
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
        <MediaErrorState
          title={t(
            isUnreadableLimit(results.error) ? 'media.age.mineUnreadable' : 'media.search.failed',
          )}
          onRetry={() => void results.refetch()}
        />
      ) : short === undefined || titles === null ? (
        <MediaPosterGridSkeleton
          testID="media-search-pending"
          header={
            <View style={styles.titlesHeading}>
              <MediaSkeletonText style={styles.headingShadow} width={120} />
            </View>
          }
        />
      ) : resultCount(short) === 0 ? (
        // scroll-inset-ok: padded by useBottomInset (the kit inset floored at the safe area)
        <ScrollView
          contentContainerStyle={{
            paddingBottom: bottomInset,
          }}
        >
          <EmptyState
            icon="search"
            title={t('media.search.none', { query })}
            {...(hidden === null ? {} : { body: hidden })}
          />
          <MediaElsewhereSection query={query} />
        </ScrollView>
      ) : (
        <MediaPosterGrid
          testID="media-search-titles"
          items={titles.items}
          bottomInset={SPACING['2xl']}
          header={
            titles.items.length > 0 ? (
              <View style={styles.titlesHeading}>
                <SearchHeading
                  title={t('media.search.group.titles')}
                  shown={titles.items.length}
                  total={titles.total}
                  state={titles.state}
                  onShowAll={titles.onShowAll}
                  testID="media-search-titles-all"
                />
              </View>
            ) : undefined
          }
          footer={
            <View style={styles.footer}>
              <MediaSearchGroups
                people={view('people', (from) => from.people, short)}
                episodes={view('episodes', (from) => from.episodes, short)}
              />
              <MediaElsewhereSection query={query} />
            </View>
          }
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  headingShadow: { fontSize: TYPOGRAPHY.size.lg },
  titlesHeading: { paddingBottom: SPACING.md },
  // The grid pads its rows; the groups under it carry their own gutter.
  footer: { marginHorizontal: -SCREEN_GUTTER },
  inputRow: { paddingHorizontal: SCREEN_GUTTER, paddingTop: SPACING.md },
  input: {
    height: 44,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.xl,
    fontSize: 16,
  },
})
