/**
 * MediaSeriesInfoSheet — everything the hub says about a series, in a
 * full-height sheet: title, year and seasons, how much is watched, and the
 * whole overview. Dragging the sheet down closes it.
 */
import React from 'react'
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import type { DetailFact } from '../media-watchlist.js'
import { SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import { useMediaT } from '../use-media-t.js'

export interface MediaSeriesInfo {
  readonly title: string
  /** Year and season count, already joined. */
  readonly meta: string
  readonly overview: string | null
  readonly watched: number
  readonly total: number
  /** Genres, runtime, certification and credits the hub knows; an empty one is absent. */
  readonly facts?: readonly DetailFact[]
}

export interface MediaSeriesInfoSheetProps {
  /** `null` closes the sheet. */
  readonly info: MediaSeriesInfo | null
  /** The sheet's heading; a series by default. */
  readonly heading?: string
  readonly onClose: () => void
}

export function MediaSeriesInfoSheet({
  info,
  heading,
  onClose,
}: MediaSeriesInfoSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <SheetModal
      visible={info !== null}
      onClose={onClose}
      testID="media-series-info-sheet"
      sheetStyle={[
        styles.sheet,
        {
          backgroundColor: colors.backgroundElevated,
          height: height - insets.top - SPACING.xl,
          paddingBottom: insets.bottom + SPACING.lg,
        },
      ]}
    >
      <SheetHeader title={heading ?? t('media.series.info')} onClose={onClose} />
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
          {info?.title ?? ''}
        </Text>
        {info !== null && info.meta.length > 0 ? (
          <Text style={[styles.meta, { color: colors.foregroundMuted }]}>{info.meta}</Text>
        ) : null}
        {info !== null && info.total > 0 ? (
          <Text style={[styles.meta, { color: colors.foregroundMuted }]}>
            {t('media.series.episodesWatched', {
              watched: info.watched,
              total: info.total,
            })}
          </Text>
        ) : null}
        {(info?.facts ?? []).map((fact) => (
          <View key={fact.key} style={styles.fact} testID={`media-info-${fact.key}`}>
            <Text style={[styles.factLabel, { color: colors.foregroundMuted }]}>
              {t(`media.info.${fact.key}`)}
            </Text>
            <Text style={[styles.factValue, { color: colors.foreground }]}>{fact.value}</Text>
          </View>
        ))}
        <Text
          style={[
            styles.overview,
            {
              color: info?.overview ? colors.foreground : colors.foregroundMuted,
            },
          ]}
        >
          {info?.overview ? info.overview : t('media.series.noOverview')}
        </Text>
      </ScrollView>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
    paddingHorizontal: SPACING.xl,
  },
  body: { gap: SPACING.md, paddingTop: SPACING.lg },
  title: { fontSize: 24, fontWeight: TYPOGRAPHY.weight.bold },
  meta: { fontSize: TYPOGRAPHY.size.md },
  fact: { gap: SPACING.xs },
  factLabel: { fontSize: TYPOGRAPHY.size.sm },
  factValue: { fontSize: TYPOGRAPHY.size.md },
  overview: { fontSize: TYPOGRAPHY.size.md, lineHeight: 22 },
})
