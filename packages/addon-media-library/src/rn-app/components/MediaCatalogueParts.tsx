/**
 * MediaCatalogueParts — what the lists of the Catalogue share: the rows shown while one is read, the
 * page of one that could not be, the line that says a part of it could not be read, a heading inside a
 * list, and the pill of a title.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { EmptyState, haptics, Icon, StatusPill, useKitTheme } from '@dominevo/viewer-kit'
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
  /** Said after the heading, smaller. */
  readonly note?: string
  /** Said at the end of a plain heading: how many are under it. */
  readonly count?: string
  /** What stands at the end of the line. */
  readonly end?: React.ReactNode
  /** What it is about is not part of the list. */
  readonly faded?: boolean
  /** With `onPress`: whether what is under it is shown. */
  readonly open?: boolean
  readonly onPress?: () => void
  readonly testID?: string
}

const HEADING_ICON = 16
const FADED = 0.7

export function CatalogueHeading({
  text,
  strong = false,
  note,
  count,
  end,
  faded = false,
  open = false,
  onPress,
  testID,
}: CatalogueHeadingProps): React.JSX.Element {
  const { colors } = useKitTheme()
  if (note !== undefined) {
    const line = (
      <>
        <Icon
          name={onPress === undefined ? 'minus' : open ? 'chevron-down' : 'chevron-right'}
          size={HEADING_ICON}
          color={colors.foregroundMuted}
        />
        <Text style={[styles.headingStrong, { color: colors.foreground }]}>{text}</Text>
        <Text style={[styles.headingNote, { color: colors.foregroundMuted }]} numberOfLines={1}>
          {note}
        </Text>
        {end === undefined ? null : <View>{end}</View>}
      </>
    )
    const style = [styles.headingLine, faded ? styles.faded : null]
    return onPress === undefined ? (
      <View style={style} testID={testID}>
        {line}
      </View>
    ) : (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        testID={testID}
        style={style}
        onPress={() => {
          haptics.tap()
          onPress()
        }}
      >
        {line}
      </Pressable>
    )
  }
  return (
    <View style={[styles.headingPlain, styles.headingSpace]}>
      <Text
        accessibilityRole="header"
        style={[styles.headingText, { color: strong ? colors.primary : colors.foregroundMuted }]}
      >
        {text}
      </Text>
      {count === undefined ? null : (
        <Text style={[styles.headingCount, { color: colors.foregroundMuted }]}>{count}</Text>
      )}
    </View>
  )
}

export interface CatalogueNoticeProps {
  readonly text: string
  /** What can be done about it; absent for a word that asks nothing. */
  readonly onRetry?: () => void
  /** What pressing it does, when it is not reading again ("Undo"). */
  readonly actionLabel?: string
  /** What was pressed is on its way: a second press does nothing. */
  readonly busy?: boolean
  readonly testID: string
}

/** A line under what it is about, and what can be done: a part that could not be read, a thing just done. */
export function CatalogueNotice({
  text,
  onRetry,
  actionLabel,
  busy = false,
  testID,
}: CatalogueNoticeProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  return (
    <View style={styles.notice} testID={testID}>
      <Icon name="info" size={TYPOGRAPHY.size.lg} color={colors.foregroundMuted} />
      <Text style={[styles.noticeText, { color: colors.foregroundMuted }]}>{text}</Text>
      {onRetry === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          hitSlop={SPACING.lg}
          testID={`${testID}-retry`}
          onPress={() => {
            haptics.tap()
            onRetry()
          }}
        >
          <Text style={[styles.noticeAction, { color: colors.primary }]}>
            {busy ? t('media.catalogue.following') : (actionLabel ?? t('media.common.retry'))}
          </Text>
        </Pressable>
      )}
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

/** The glyph the kit's own word does not have; `null` leaves the kit's. */
const pillIcon = ({ tone, icon }: FollowPill): string | null =>
  icon !== undefined ? icon : tone === 'unknown' ? 'calendar' : null

export function CataloguePill({ pill }: { readonly pill: FollowPill }): React.JSX.Element {
  const t = useMediaT()
  const icon = pillIcon(pill)
  return (
    <StatusPill
      size="sm"
      status={pill.tone}
      label={t(pill.key, pill.values)}
      {...(icon === null ? {} : { icon })}
    />
  )
}

/** Who may not use the Catalogue is told whom to ask. */
export function CatalogueAdminOnly(): React.JSX.Element {
  const t = useMediaT()
  return (
    <EmptyState
      icon="library"
      title={t('media.catalogue.adminOnly')}
      body={t('media.catalogue.adminOnlyBody')}
    />
  )
}

/** The pieces of a line, said and put together. */
export function usePhrases(): (phrases: readonly Phrase[]) => string {
  const t = useMediaT()
  return (phrases) => phrases.map((phrase) => t(phrase.key, phrase.values)).join(' · ')
}

/** The same as a sentence of its own: it begins with a capital letter. */
export function useSentence(): (phrases: readonly Phrase[]) => string {
  const say = usePhrases()
  return (phrases) => {
    const words = say(phrases)
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
}

const styles = StyleSheet.create({
  notice: { flexDirection: 'row', gap: SPACING.md, paddingTop: SPACING.lg },
  noticeText: { flex: 1, fontSize: TYPOGRAPHY.size.sm, lineHeight: 17 },
  noticeAction: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.bold,
    lineHeight: 17,
  },
  headingLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.md,
  },
  headingStrong: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  headingNote: { flex: 1, fontSize: TYPOGRAPHY.size.sm },
  faded: { opacity: FADED },
  headingPlain: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACING.md },
  headingCount: { fontSize: TYPOGRAPHY.size.sm },
  headingText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
  headingSpace: { paddingTop: SPACING.xl, paddingBottom: SPACING.sm },
})
