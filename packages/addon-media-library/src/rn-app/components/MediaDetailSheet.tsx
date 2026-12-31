/**
 * MediaDetailSheet — the one layout of a detail sheet (an episode, a series, a film): the header,
 * the picture, the whole title, the meta line, what can be done, the whole description, a read that
 * failed and the facts in their boxes. The sheet is as tall as what it says up to a share of the
 * window: the page it was opened from stays in sight above it and the body scrolls inside.
 */
import React from 'react'
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { LONG_SHEET_SHARE, RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { MediaUrls } from '../media-urls.js'
import { useMediaT } from '../use-media-t.js'
import { MediaFactsBox, MediaFactsBoxSkeleton, type MediaFact } from './MediaFactsBox.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaPoster } from './MediaPoster.js'

/** The widest the picture grows, and its shape. */
const PICTURE_MAX = 480
const PICTURE_RATIO = 9 / 16

export interface MediaDetailSheetProps {
  readonly visible: boolean
  readonly testID: string
  readonly onClose: () => void
  /** A `MediaDetailBody`, while there is something to say. */
  readonly children: React.ReactNode
}

export function MediaDetailSheet({
  visible,
  testID,
  onClose,
  children,
}: MediaDetailSheetProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      testID={testID}
      sheetStyle={[
        styles.sheet,
        {
          backgroundColor: colors.backgroundElevated,
          maxHeight: Math.round(height * LONG_SHEET_SHARE),
          paddingBottom: insets.bottom + SPACING.lg,
        },
      ]}
    >
      {children}
    </SheetModal>
  )
}

export interface MediaDetailPicture {
  readonly uri: string | null
  readonly headersFor: MediaUrls['headersFor']
  readonly progress?: number
  readonly watchedLabel?: string
  readonly busyLabel?: string
}

export interface MediaDetailFacts {
  readonly testID: string
  readonly facts: readonly MediaFact[]
}

export interface MediaDetailFailedRead {
  readonly testID: string
  readonly message: string
  readonly onRetry: () => void
}

export interface MediaDetailBodyProps {
  /** The header's line: short, so never the only place of the name. */
  readonly heading: string
  readonly onClose: () => void
  readonly picture: MediaDetailPicture
  readonly title: string
  /** Joined on one line; empty, there is no line. */
  readonly meta: readonly string[]
  /** A second line under the meta one. */
  readonly note?: string | null
  readonly actions?: React.ReactNode
  readonly overview: string | null
  /** Said in the description's place when there is none; absent, nothing is said. */
  readonly noOverview?: string
  readonly failed: MediaDetailFailedRead | null
  /** A box with nothing known is not drawn. */
  readonly boxes: readonly MediaDetailFacts[]
  /** Some of the facts are still on their way. */
  readonly pending: boolean
}

export function MediaDetailBody({
  heading,
  onClose,
  picture,
  title,
  meta,
  note,
  actions,
  overview,
  noOverview,
  failed,
  boxes,
  pending,
}: MediaDetailBodyProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const { width } = useWindowDimensions()
  const pictureWidth = Math.min(width - SPACING.xl * 2, PICTURE_MAX)
  const described = overview !== null && overview.length > 0
  const { uri, headersFor, ...overlay } = picture

  return (
    <>
      <SheetHeader title={heading} onClose={onClose} />
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.body}
        testID="media-detail-body"
      >
        <View style={styles.picture} testID="media-detail-picture">
          <MediaPoster
            uri={uri}
            headersFor={headersFor}
            width={pictureWidth}
            height={Math.round(pictureWidth * PICTURE_RATIO)}
            {...overlay}
          />
        </View>
        <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
          {title}
        </Text>
        {meta.length > 0 ? (
          <Text style={[styles.meta, { color: colors.foregroundMuted }]}>{meta.join(' · ')}</Text>
        ) : null}
        {note ? <Text style={[styles.meta, { color: colors.foregroundMuted }]}>{note}</Text> : null}
        {actions}
        {described ? (
          <Text style={[styles.overview, { color: colors.foreground }]}>{overview}</Text>
        ) : noOverview !== undefined ? (
          <Text style={[styles.overview, { color: colors.foregroundMuted }]}>{noOverview}</Text>
        ) : null}
        {failed !== null ? (
          <View style={styles.failed} testID={failed.testID}>
            <Text style={[styles.meta, { color: colors.danger }]}>{failed.message}</Text>
            <MediaOutlineButton label={t('media.common.retry')} compact onPress={failed.onRetry} />
          </View>
        ) : null}
        {boxes.map((box) => (
          <MediaFactsBox key={box.testID} facts={box.facts} layout="rows" testID={box.testID} />
        ))}
        {pending ? <MediaFactsBoxSkeleton layout="rows" /> : null}
      </ScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
    paddingHorizontal: SPACING.xl,
  },
  scroll: { flexShrink: 1 },
  body: { gap: SPACING.lg, paddingTop: SPACING.md },
  picture: { alignItems: 'center' },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  meta: { fontSize: TYPOGRAPHY.size.md },
  failed: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.md },
  overview: { fontSize: TYPOGRAPHY.size.md, lineHeight: 22 },
})
