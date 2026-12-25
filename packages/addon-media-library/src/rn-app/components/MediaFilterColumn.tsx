/**
 * MediaFilterColumn — the filters of a list on a wide window: a column of tick boxes, each with
 * how many titles it would show, grouped as state, genre, year and age. The kit has no tick box with a
 * count, so the row is drawn here from the theme tokens.
 */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Icon, haptics, useKitTheme } from '@dominevo/viewer-kit'
import {
  decadeLabel,
  filterCount,
  toggled,
  withoutFilters,
  type BrowseChoice,
  type MediaBrowseFacets,
} from '../media-browse.js'
import { ageLabel } from '../media-age.js'
import { STATE_KEY } from '../media-browse-labels.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'
import { MediaSkeleton, MediaSkeletonText, skeletonKeys } from './MediaSkeleton.js'

export const FILTER_COLUMN_WIDTH = 248
const BOX = 18
const TICK = 14
const ROW_HEIGHT = 36

interface TickRowProps {
  readonly label: string
  readonly count: number
  readonly checked: boolean
  readonly onToggle: () => void
  readonly testID: string
}

function TickRow({ label, count, checked, onToggle, testID }: TickRowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={`${label}, ${count}`}
      testID={testID}
      style={styles.row}
      onPress={() => {
        haptics.tap()
        onToggle()
      }}
    >
      <View
        style={[
          styles.box,
          {
            borderColor: checked ? colors.primary : colors.border,
            backgroundColor: checked ? colors.primary : 'transparent',
          },
        ]}
      >
        {checked ? <Icon name="check" size={TICK} color={colors.primaryForeground} /> : null}
      </View>
      <Text style={[styles.label, { color: colors.foreground }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.count, { color: colors.foregroundMuted }]}>{count}</Text>
    </Pressable>
  )
}

interface GroupProps {
  readonly title: string
  readonly children: React.ReactNode
}

function Group({ title, children }: GroupProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={styles.group}>
      <Text style={[styles.heading, { color: colors.foregroundMuted }]} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  )
}

export interface MediaFilterColumnProps {
  readonly facets: MediaBrowseFacets
  readonly choice: BrowseChoice
  readonly onChange: (choice: BrowseChoice) => void
  readonly bottomInset: number
}

export function MediaFilterColumn({
  facets,
  choice,
  onChange,
  bottomInset,
}: MediaFilterColumnProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const any = filterCount(choice) > 0
  return (
    <View
      style={[styles.column, { borderRightColor: colors.borderSubtle }]}
      testID="media-filter-column"
      accessibilityLabel={t('media.browse.filter.title')}
    >
      {/* scroll-inset-ok: padded by the caller's bottom inset */}
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}>
        {facets.states.length > 0 ? (
          <Group title={t('media.browse.filter.state')}>
            {facets.states.map((entry) => (
              <TickRow
                key={entry.value}
                testID={`media-filter-state-${entry.value}`}
                label={t(STATE_KEY[entry.value])}
                count={entry.count}
                checked={choice.states.includes(entry.value)}
                onToggle={() =>
                  onChange({ ...choice, states: toggled(choice.states, entry.value) })
                }
              />
            ))}
          </Group>
        ) : null}
        {facets.genres.length > 0 ? (
          <Group title={t('media.browse.filter.genre')}>
            {facets.genres.map((entry) => (
              <TickRow
                key={entry.value}
                testID={`media-filter-genre-${entry.value}`}
                label={entry.value}
                count={entry.count}
                checked={choice.genres.includes(entry.value)}
                onToggle={() =>
                  onChange({ ...choice, genres: toggled(choice.genres, entry.value) })
                }
              />
            ))}
          </Group>
        ) : null}
        {facets.decades.length > 0 ? (
          <Group title={t('media.browse.filter.year')}>
            {facets.decades.map((entry) => (
              <TickRow
                key={entry.value}
                testID={`media-filter-decade-${entry.value}`}
                label={decadeLabel(entry.value)}
                count={entry.count}
                checked={choice.decades.includes(entry.value)}
                onToggle={() =>
                  onChange({ ...choice, decades: toggled(choice.decades, entry.value) })
                }
              />
            ))}
          </Group>
        ) : null}
        {facets.ages.length > 0 ? (
          <Group title={t('media.browse.filter.age')}>
            {facets.ages.map((entry) => (
              <TickRow
                key={entry.value}
                testID={`media-filter-age-${entry.value}`}
                label={ageLabel(t, entry.value)}
                count={entry.count}
                checked={choice.ages.includes(entry.value)}
                onToggle={() => onChange({ ...choice, ages: toggled(choice.ages, entry.value) })}
              />
            ))}
          </Group>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !any }}
          disabled={!any}
          testID="media-filter-reset"
          style={styles.reset}
          onPress={() => {
            haptics.tap()
            onChange(withoutFilters(choice))
          }}
        >
          <Text
            style={[styles.resetText, { color: any ? colors.primary : colors.foregroundDisabled }]}
          >
            {t('media.browse.filter.resetAll')}
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  )
}

const SHADOW_GROUPS = 3
const SHADOW_ROWS = 6

/** The column while the hub has not said which filters the section has. */
export function MediaFilterColumnSkeleton(): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={[styles.column, styles.shadows, { borderRightColor: colors.borderSubtle }]}>
      <View style={styles.content}>
        {skeletonKeys(SHADOW_GROUPS).map((group) => (
          <View key={group} style={styles.group}>
            <MediaSkeletonText style={styles.heading} width="40%" />
            {skeletonKeys(SHADOW_ROWS).map((row) => (
              <View key={row} style={styles.row}>
                <MediaSkeleton style={styles.boxShadow} />
                <View style={styles.label}>
                  <MediaSkeletonText style={styles.labelText} width="70%" />
                </View>
              </View>
            ))}
          </View>
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  column: { width: FILTER_COLUMN_WIDTH, flexGrow: 0, borderRightWidth: StyleSheet.hairlineWidth },
  content: { paddingHorizontal: SPACING.xl, paddingTop: SPACING.lg, gap: SPACING.xl },
  group: { gap: SPACING.xs },
  heading: {
    fontSize: TYPOGRAPHY.size.sm,
    fontWeight: TYPOGRAPHY.weight.bold,
    paddingBottom: SPACING.sm,
  },
  row: { height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  box: {
    width: BOX,
    height: BOX,
    borderRadius: RADIUS.sm,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxShadow: { width: BOX, height: BOX, borderRadius: RADIUS.sm },
  shadows: { overflow: 'hidden' },
  label: { flex: 1, fontSize: TYPOGRAPHY.size.md },
  labelText: { fontSize: TYPOGRAPHY.size.md },
  count: { fontSize: TYPOGRAPHY.size.sm, ...TABULAR },
  reset: { height: ROW_HEIGHT, justifyContent: 'center' },
  resetText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
