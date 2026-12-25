/**
 * InboxSearch — the search of the History with the Filters button inside the field (planning#1600). The field is the
 * kit's; it has no place for a button after the text, so both sit in one frame and the button covers the field's
 * right edge. The number of filters in force is on the button and in its spoken name.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, SearchField, useKitTheme } from '@dominevo/viewer-kit'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

export function InboxSearch({
  value,
  onChange,
  filterCount,
  onFilters,
}: {
  readonly value: string
  readonly onChange: (text: string) => void
  readonly filterCount: number
  readonly onFilters: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const t = useNcT()
  const on = filterCount > 0
  return (
    <View style={[styles.frame, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.field}>
        <SearchField
          value={value}
          onChange={onChange}
          placeholder={t('app.inbox.search')}
          testID="nc-inbox-search"
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          on ? t('app.inbox.filtersOn', { count: filterCount }) : t('app.inbox.filters')
        }
        testID="nc-inbox-filters"
        onPress={onFilters}
        style={[styles.button, { backgroundColor: colors.surface }]}
      >
        <Icon
          name="sliders-horizontal"
          size={ICON.lg}
          color={on ? colors.primary : colors.foregroundMuted}
        />
        {on ? (
          <View style={[styles.badge, { backgroundColor: colors.primary }]}>
            <Text style={[styles.count, { color: colors.primaryForeground }]}>{filterCount}</Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  )
}

/** The kit field's own right edge (its border and its rounding), under the button. */
const UNDER_BUTTON = SPACING.md

const styles = StyleSheet.create({
  frame: {
    flexDirection: 'row',
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  field: {
    flex: 1,
    minWidth: 0,
    marginTop: -StyleSheet.hairlineWidth,
    marginBottom: -StyleSheet.hairlineWidth,
    marginLeft: -StyleSheet.hairlineWidth,
    marginRight: -UNDER_BUTTON,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    zIndex: 1,
  },
  badge: {
    minWidth: 18,
    height: 18,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
  },
  count: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
})
