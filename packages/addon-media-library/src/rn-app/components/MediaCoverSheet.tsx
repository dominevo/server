/**
 * MediaCoverSheet — the picture of one season, picked from what the hub lists: the sources' posters,
 * the series poster and the picture files of the season's folder, filtered by the words on them.
 */
import React, { useState } from 'react'
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SheetHeader, SheetModal, haptics, useKitLanguage, useKitTheme } from '@dominevo/viewer-kit'
import type { MediaSeasonCover } from '@dominevo/types'
import {
  ALL_COVERS,
  TEXTLESS_COVERS,
  coverFilters,
  coverTileWidth,
  filteredCovers,
} from '../media-season-covers.js'
import { languageName } from '../media-tracks.js'
import { LONG_SHEET_SHARE, RADIUS, SPACING, TYPOGRAPHY, withAlpha } from '../media-tokens.js'
import { useMediaUrls } from '../use-media.js'
import { useMediaNotice } from '../use-media-notice.js'
import { useMediaT } from '../use-media-t.js'
import { useSeasonCovers, useSetSeasonCover } from '../use-season-covers.js'
import { MediaErrorState } from '../MediaErrorState.js'
import { MediaPageNote } from './MediaPageNote.js'
import { MediaPillBar } from './MediaPillBar.js'
import { MediaPoster } from './MediaPoster.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'
import { MediaSkeleton } from './MediaSkeleton.js'

/** The widest the grid of pictures grows, on a computer. */
const GRID_MAX = 480
const FRAME = 2
const LABEL_BACKDROP = 0.75
/** The tile of the automatic picture; no listed one has this id (they are hex). */
const AUTOMATIC = 'auto'

export interface MediaCoverSheetProps {
  readonly seriesId: string
  /** `null` closes the sheet. */
  readonly seasonNumber: number | null
  readonly onClose: () => void
}

interface Tile {
  readonly id: string
  readonly previewUrl: string | null
  readonly label: string
}

export function MediaCoverSheet({
  seriesId,
  seasonNumber,
  onClose,
}: MediaCoverSheetProps): React.JSX.Element {
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <SheetModal
      visible={seasonNumber !== null}
      onClose={onClose}
      testID="media-cover-sheet"
      sheetStyle={[
        styles.sheet,
        {
          backgroundColor: colors.backgroundElevated,
          maxHeight: Math.round(height * LONG_SHEET_SHARE),
          paddingBottom: insets.bottom + SPACING.lg,
        },
      ]}
    >
      {seasonNumber === null ? null : (
        <CoverBody
          key={seasonNumber}
          seriesId={seriesId}
          seasonNumber={seasonNumber}
          onClose={onClose}
        />
      )}
    </SheetModal>
  )
}

interface CoverBodyProps {
  readonly seriesId: string
  readonly seasonNumber: number
  readonly onClose: () => void
}

function CoverBody({ seriesId, seasonNumber, onClose }: CoverBodyProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const urls = useMediaUrls()
  const { width } = useWindowDimensions()
  const notice = useMediaNotice()
  const covers = useSeasonCovers(seriesId, seasonNumber)
  const { save, saving } = useSetSeasonCover(seriesId)
  const [filter, setFilter] = useState(ALL_COVERS)
  const [picked, setPicked] = useState<string | null>(null)
  const locale = useKitLanguage().resolved
  const data = covers.data
  const current = data === undefined ? null : (data.chosenId ?? AUTOMATIC)
  const selected = picked ?? current
  // The sheet has margins of its own: the grid is as wide as it is laid out, not as the window.
  const [bodyWidth, setBodyWidth] = useState<number | null>(null)
  const tileWidth = coverTileWidth(
    Math.min(bodyWidth ?? width, GRID_MAX) - SPACING.xl * 2,
    SPACING.md,
    FRAME,
  )

  const labelOf = (cover: MediaSeasonCover): string => {
    if (cover.kind === 'series') return t('media.cover.fromSeries')
    if (cover.kind === 'file') return t('media.cover.localFile')
    if (cover.textless) return t('media.cover.textless')
    return languageName(cover.language, locale) ?? t('media.cover.poster')
  }
  const tiles: readonly Tile[] =
    data === undefined
      ? []
      : [
          ...(filter === ALL_COVERS
            ? [
                {
                  id: AUTOMATIC,
                  previewUrl: data.automaticUrl,
                  label: t('media.cover.automatic'),
                },
              ]
            : []),
          ...filteredCovers(data.covers, filter).map((cover) => ({
            id: cover.id,
            previewUrl: cover.previewUrl,
            label: labelOf(cover),
          })),
        ]
  const filters = coverFilters(data?.covers ?? [], locale)

  const use = (): void => {
    if (selected === null || selected === current) {
      onClose()
      return
    }
    // save-discard: the sheet's own button is the explicit save of the choice
    void save({ seasonNumber, coverId: selected === AUTOMATIC ? null : selected }).then(
      onClose,
      () => notice({ title: t('media.cover.saveFailed') }),
    )
  }

  return (
    <View
      style={styles.body}
      onLayout={(event: LayoutChangeEvent) => setBodyWidth(event.nativeEvent.layout.width)}
    >
      <SheetHeader title={t('media.cover.title', { number: seasonNumber })} onClose={onClose} />
      {covers.isError ? (
        <MediaErrorState
          title={t('media.cover.loadFailed')}
          onRetry={() => void covers.refetch()}
        />
      ) : data === undefined ? (
        <MediaSkeleton testID="media-cover-pending" style={{ height: tileWidth * 3 }} />
      ) : (
        <>
          <MediaPillBar
            testID="media-cover-filter"
            opened={null}
            selected={[filter]}
            onPress={setFilter}
            options={filters.map((entry) => ({
              id: entry.id,
              label:
                entry.name ??
                t(entry.id === TEXTLESS_COVERS ? 'media.cover.textless' : 'media.cover.all'),
            }))}
          />
          {data.unread ? (
            <View style={styles.unread}>
              <MediaPageNote tone="warning" text={t('media.cover.unread')} />
            </View>
          ) : null}
          {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
          <ScrollView style={styles.scroll} contentContainerStyle={styles.grid}>
            {tiles.map((tile) => {
              const on = tile.id === selected
              return (
                <Pressable
                  key={tile.id}
                  accessibilityRole="button"
                  accessibilityLabel={tile.label}
                  accessibilityState={{ selected: on }}
                  testID={`media-cover-${tile.id}`}
                  onPress={() => {
                    haptics.tap()
                    setPicked(tile.id)
                  }}
                  style={[
                    styles.tile,
                    { borderColor: on ? colors.primary : colors.backgroundElevated },
                  ]}
                >
                  <MediaPoster
                    uri={urls.resolve(tile.previewUrl)}
                    headersFor={urls.headersFor}
                    width={tileWidth}
                    height={Math.round(tileWidth * 1.5)}
                  />
                  <View
                    style={[
                      styles.label,
                      { backgroundColor: withAlpha(colors.background, LABEL_BACKDROP) },
                    ]}
                  >
                    <Text style={[styles.labelText, { color: colors.foreground }]}>
                      {tile.label}
                    </Text>
                  </View>
                </Pressable>
              )
            })}
          </ScrollView>
        </>
      )}
      <Text style={[styles.hint, { color: colors.foregroundMuted }]}>{t('media.cover.hint')}</Text>
      <MediaPrimaryButton
        testID="media-cover-use"
        icon="check"
        label={t('media.cover.use')}
        disabled={data === undefined || saving}
        onPress={use}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
  },
  body: { flexShrink: 1, paddingHorizontal: SPACING.xl, gap: SPACING.lg },
  unread: { flexShrink: 0 },
  scroll: { flexShrink: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  tile: { borderWidth: FRAME, borderRadius: RADIUS.xl },
  label: {
    position: 'absolute',
    left: SPACING.sm,
    bottom: SPACING.sm,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
  labelText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
  hint: { fontSize: TYPOGRAPHY.size.sm },
})
