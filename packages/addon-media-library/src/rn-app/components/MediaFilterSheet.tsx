/**
 * MediaFilterSheet — one filter of a list on a phone (the genres, or the years): every value the
 * section holds with how many titles it would show, more than one at a time. A tap applies at once,
 * so the button that closes the sheet says how many titles are left. The kit's chips scroll on one
 * line and carry no count, so the wrapped chip is drawn here from the theme tokens.
 */
import React from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SheetHeader, SheetModal, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { toggled } from '../media-browse.js'
import { RADIUS, SPACING, TABULAR, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'
import { MediaPrimaryButton } from './MediaPrimaryButton.js'

/** The share of the window a filter sheet may take before its values scroll. */
const SHEET_HEIGHT_SHARE = 0.7

export interface FilterSheetOption {
  readonly id: string
  readonly label: string
  readonly count: number
}

export interface MediaFilterSheetProps {
  readonly visible: boolean
  readonly title: string
  readonly hint?: string
  readonly options: readonly FilterSheetOption[]
  readonly selected: readonly string[]
  readonly onChange: (selected: readonly string[]) => void
  /** The closing button: "Show 31 movies". */
  readonly showLabel: string
  readonly onClose: () => void
  readonly testID: string
}

export function MediaFilterSheet({
  visible,
  title,
  hint,
  options,
  selected,
  onChange,
  showLabel,
  onClose,
  testID,
}: MediaFilterSheetProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      testID={testID}
      dialogLabel={title}
      sheetStyle={[
        styles.sheet,
        {
          backgroundColor: colors.backgroundElevated,
          maxHeight: Math.round(height * SHEET_HEIGHT_SHARE),
          paddingBottom: insets.bottom + SPACING.lg,
        },
      ]}
    >
      <View style={styles.body}>
        <SheetHeader title={title} onClose={onClose} />
        {hint !== undefined ? (
          <Text style={[styles.hint, { color: colors.foregroundMuted }]}>{hint}</Text>
        ) : null}
        {/* scroll-inset-ok: inside a sheet, which pads its own foot */}
        <ScrollView style={styles.values} contentContainerStyle={styles.valuesContent}>
          <View style={styles.wrap} testID={`${testID}-values`}>
            {options.map((option) => {
              const on = selected.includes(option.id)
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${option.label}, ${option.count}`}
                  testID={`${testID}-value-${option.id}`}
                  style={[
                    styles.chip,
                    {
                      borderColor: on ? colors.primary : colors.border,
                      backgroundColor: on ? colors.primary : colors.surface,
                    },
                  ]}
                  onPress={() => {
                    haptics.tap()
                    onChange(toggled(selected, option.id))
                  }}
                >
                  <Text
                    style={[
                      styles.chipLabel,
                      { color: on ? colors.primaryForeground : colors.foreground },
                    ]}
                  >
                    {option.label}
                  </Text>
                  <Text
                    style={[
                      styles.chipCount,
                      { color: on ? colors.primaryForeground : colors.foregroundMuted },
                    ]}
                  >
                    {option.count}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </ScrollView>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: selected.length === 0 }}
            disabled={selected.length === 0}
            testID={`${testID}-reset`}
            style={styles.reset}
            onPress={() => {
              haptics.tap()
              onChange([])
            }}
          >
            <Text
              style={[
                styles.resetText,
                { color: selected.length === 0 ? colors.foregroundDisabled : colors.foreground },
              ]}
            >
              {t('media.browse.filter.reset')}
            </Text>
          </Pressable>
          <MediaPrimaryButton
            icon="check"
            label={showLabel}
            grow
            testID={`${testID}-show`}
            onPress={onClose}
          />
        </View>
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
  body: { paddingHorizontal: SPACING.xl, gap: SPACING.lg, flexShrink: 1 },
  hint: { fontSize: TYPOGRAPHY.size.md },
  values: { flexGrow: 0, flexShrink: 1 },
  valuesContent: { paddingVertical: SPACING.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  chip: {
    height: 36,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  chipLabel: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  chipCount: { fontSize: TYPOGRAPHY.size.sm, ...TABULAR },
  actions: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  reset: { height: 48, paddingHorizontal: SPACING.lg, justifyContent: 'center' },
  resetText: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
})
