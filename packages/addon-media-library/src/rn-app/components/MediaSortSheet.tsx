/**
 * MediaSortSheet — the order of a list: what it is sorted by and in which direction, in the kit's
 * sheet. A pick applies at once; picking another field starts in that field's usual direction.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, MenuRow, SheetHeader, SheetModal, useKitTheme } from '@dominevo/viewer-kit'
import {
  SORTS,
  defaultDirection,
  type MediaBrowseSort,
  type SortDirection,
} from '../media-browse.js'
import { SORT_KEY, directionLabel } from '../media-browse-labels.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

const CHECK = 18
const DIRECTIONS: readonly SortDirection[] = ['asc', 'desc']

export interface MediaSortSheetProps {
  readonly visible: boolean
  readonly sort: MediaBrowseSort
  readonly onChange: (sort: MediaBrowseSort) => void
  readonly onClose: () => void
}

export function MediaSortSheet({
  visible,
  sort,
  onChange,
  onClose,
}: MediaSortSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const check = <Icon name="check" size={CHECK} color={colors.primary} />
  // The directions in the order a person expects for the field: its usual one first.
  const directions = defaultDirection(sort.by) === 'asc' ? DIRECTIONS : [...DIRECTIONS].reverse()
  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      testID="media-sort-sheet"
      dialogLabel={t('media.browse.sort.title')}
      sheetStyle={[
        styles.sheet,
        { backgroundColor: colors.backgroundElevated, paddingBottom: insets.bottom + SPACING.lg },
      ]}
    >
      <View style={styles.body}>
        <SheetHeader title={t('media.browse.sort.title')} onClose={onClose} />
        {SORTS.map((by) => (
          <MenuRow
            key={by}
            testID={`media-sort-${by}`}
            label={t(SORT_KEY[by])}
            selected={sort.by === by}
            trailing={sort.by === by ? check : undefined}
            onPress={() => {
              if (sort.by !== by) onChange({ by, direction: defaultDirection(by) })
            }}
          />
        ))}
        <Text
          style={[styles.heading, { color: colors.foregroundMuted }]}
          accessibilityRole="header"
        >
          {t('media.browse.sort.direction')}
        </Text>
        {directions.map((direction) => (
          <MenuRow
            key={direction}
            testID={`media-sort-${direction}`}
            label={directionLabel(t, { by: sort.by, direction })}
            selected={sort.direction === direction}
            trailing={sort.direction === direction ? check : undefined}
            onPress={() => {
              if (sort.direction !== direction) onChange({ by: sort.by, direction })
            }}
          />
        ))}
      </View>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingTop: SPACING.md,
  },
  body: { paddingHorizontal: SPACING.xl, gap: SPACING.xs },
  heading: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.medium,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
})
