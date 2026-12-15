/**
 * DeviceFilterBar — the picker's search field and its type facet chips. The viewer's area and
 * location facets need the areas read per camera; this build narrows by name and type only.
 */
import React from 'react'
import { useKitTheme } from '@dominevo/viewer-kit'
import { ScrollView, TextInput, View } from 'react-native'
import { Chip } from '../NcUi.js'
import { SPACING, RADIUS, CONTROL, TYPOGRAPHY } from '../nc-tokens.js'
import {
  PICKER_NONE_KEY,
  togglePickerKey,
  type PickerFacetOption,
  type PickerFilters,
  type PickerAreasRead,
} from '../form/device-picker-model.js'

export interface DeviceFilterBarProps {
  readonly filters: PickerFilters
  readonly onFiltersChange: (next: PickerFilters) => void
  readonly typeOptions: readonly PickerFacetOption[]
  readonly areaOptions: readonly PickerFacetOption[]
  readonly locationOptions: readonly PickerFacetOption[]
  readonly areas: PickerAreasRead
  readonly searchPlaceholder: string
  readonly disabled?: boolean
}

// ui-check-ok: React Native twin of the web component; the plugin runs on host modules only
export function DeviceFilterBar({
  filters,
  onFiltersChange,
  typeOptions,
  searchPlaceholder,
  disabled = false,
}: DeviceFilterBarProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View
      style={{
        gap: SPACING.sm,
        paddingHorizontal: SPACING.lg,
        paddingBottom: SPACING.sm,
      }}
    >
      <TextInput
        testID="device-picker-search"
        value={filters.query}
        editable={!disabled}
        onChangeText={(query) => onFiltersChange({ ...filters, query })}
        placeholder={searchPlaceholder}
        placeholderTextColor={colors.foregroundSubtle}
        autoCorrect={false}
        autoCapitalize="none"
        style={{
          minHeight: CONTROL.lg,
          paddingHorizontal: SPACING.lg,
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          color: colors.foreground,
          fontSize: TYPOGRAPHY.size.md,
        }}
      />
      {typeOptions.length > 1 ? (
        // scroll-inset-ok: a horizontal strip, not a screen scroller
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ flexDirection: 'row', gap: SPACING.xs }}>
            {typeOptions.map((option) => (
              <Chip
                key={option.key}
                label={option.label === null || option.key === PICKER_NONE_KEY ? '—' : option.label}
                selected={filters.types.includes(option.key)}
                onPress={() =>
                  onFiltersChange({
                    ...filters,
                    types: togglePickerKey(filters.types, option.key),
                  })
                }
              />
            ))}
          </View>
        </ScrollView>
      ) : null}
    </View>
  )
}
