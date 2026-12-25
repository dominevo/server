/**
 * MediaCatalogueParts — what the lists of the Catalogue share: the rows shown while one is read, the
 * page of one that could not be, the line that says a part of it could not be read, a heading inside a
 * list, and the pill of a title.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { haptics, Icon, StatusPill, useKitTheme } from '@dominevo/viewer-kit'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { FollowPill, Phrase } from '../media-catalogue.js'
import { episodeCode } from '../media-progress.js'
import { useMediaT } from '../use-media-t.js'
import { MediaErrorState } from '../MediaErrorState.js'
import { CATALOGUE_ROW_HEIGHT, MediaCatalogueRowSkeleton } from './MediaCatalogueRow.js'
import { MediaSkeletonText, fillCount, skeletonKeys } from './MediaSkeleton.js'

/** What a list needs of its query. */
export interface ListQuery<T> {
  readonly data: readonly T[] | undefined
  readonly isError: boolean
  readonly refetch: () => unknown
}

/** What a list looks like while it is read. */
export interface CatalogueShape {
  /** Its rows have a picture. */
  readonly poster?: boolean
  /** It has headings, one every so many rows. */
  readonly headingEvery?: number
  /** How much of the page is its own: all of it, unless other lists stand under it. */
  readonly share?: number
}

export interface CatalogueListProps<T> {
  readonly query: ListQuery<T>
  readonly failedTitle: string
  readonly shape?: CatalogueShape
  readonly children: (rows: readonly T[]) => React.ReactNode
}

const HEADING_WIDTH = 140

/** As many rows as fill the list's part of the page, each where a row will be. */
export function CatalogueListSkeleton({
  poster = false,
  headingEvery,
  share = 1,
}: CatalogueShape): React.JSX.Element {
  const { height } = useWindowDimensions()
  const rowHeight = poster ? CATALOGUE_ROW_HEIGHT.poster : CATALOGUE_ROW_HEIGHT.plain
  return (
    <View testID="media-catalogue-loading">
      {skeletonKeys(fillCount(height * share, rowHeight)).map((row) => {
        const headed = headingEvery !== undefined && row % headingEvery === 0
        return (
          <View key={row}>
            {headed ? (
              <View style={styles.headingSpace}>
                <MediaSkeletonText style={styles.headingText} width={HEADING_WIDTH} />
              </View>
            ) : null}
            <MediaCatalogueRowSkeleton poster={poster} first={row === 0 || headed} />
          </View>
        )
      })}
    </View>
  )
}

/**
 * A list once it is known. While it is read there are shadows; one that could not be read says so,
 * also where an older answer had nothing in it: "nothing" is said only by the hub.
 */
export function CatalogueList<T>({
  query,
  failedTitle,
  shape,
  children,
}: CatalogueListProps<T>): React.JSX.Element {
  const { data } = query
  if (query.isError && (data === undefined || data.length === 0))
    return <MediaErrorState title={failedTitle} onRetry={() => void query.refetch()} />
  if (data === undefined) return <CatalogueListSkeleton {...shape} />
  return <>{children(data)}</>
}

export interface CatalogueHeadingProps {
  readonly text: string
  /** The heading of today. */
  readonly strong?: boolean
}

export function CatalogueHeading({
  text,
  strong = false,
}: CatalogueHeadingProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Text
      accessibilityRole="header"
      style={[
        styles.headingText,
        styles.headingSpace,
        { color: strong ? colors.primary : colors.foregroundMuted },
      ]}
    >
      {text}
    </Text>
  )
}

export interface CatalogueNoticeProps {
  readonly text: string
  readonly onRetry: () => void
  readonly testID: string
}

/** The list is there and a part of what its rows say is not: which one, and a way to read it again. */
export function CatalogueNotice({
  text,
  onRetry,
  testID,
}: CatalogueNoticeProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <View style={styles.notice} testID={testID}>
      <Icon name="info" size={TYPOGRAPHY.size.lg} color={colors.foregroundMuted} />
      <Text style={[styles.noticeText, { color: colors.foregroundMuted }]}>{text}</Text>
      <Pressable
        accessibilityRole="button"
        hitSlop={SPACING.lg}
        testID={`${testID}-retry`}
        onPress={() => {
          haptics.tap()
          onRetry()
        }}
      >
        <Text style={[styles.noticeAction, { color: colors.primary }]}>
          {t('media.common.retry')}
        </Text>
      </Pressable>
    </View>
  )
}

/** "S02E05 · The red signal"; an episode without a title is its number. */
export function episodeName(row: {
  readonly season: number
  readonly episode: number
  readonly title: string | null
}): string {
  const code = episodeCode({ seasonNumber: row.season, episodeNumber: row.episode })
  return row.title === null ? code : `${code} · ${row.title}`
}

const PILL_ICON = 'calendar'

export function CataloguePill({ pill }: { readonly pill: FollowPill }): React.JSX.Element {
  const t = useMediaT()
  return (
    <StatusPill
      size="sm"
      status={pill.tone}
      label={t(pill.key, pill.values)}
      {...(pill.tone === 'unknown' ? { icon: PILL_ICON } : {})}
    />
  )
}

/** The pieces of a line, said and put together. */
export function usePhrases(): (phrases: readonly Phrase[]) => string {
  const t = useMediaT()
  return (phrases) => phrases.map((phrase) => t(phrase.key, phrase.values)).join(' · ')
}

const styles = StyleSheet.create({
  notice: { flexDirection: 'row', gap: SPACING.md, paddingTop: SPACING.lg },
  noticeText: { flex: 1, fontSize: TYPOGRAPHY.size.sm, lineHeight: 17 },
  noticeAction: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.bold,
    lineHeight: 17,
  },
  headingText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
  headingSpace: { paddingTop: SPACING.xl, paddingBottom: SPACING.sm },
})
