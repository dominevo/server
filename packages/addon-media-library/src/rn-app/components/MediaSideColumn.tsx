/**
 * MediaSideColumn — the media sections on a computer: a column of rows with a glyph and a name, the
 * one on screen marked, and the settings at its foot. Drawn from the theme tokens because the kit's
 * section selector is a bottom bar only.
 */
import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon, haptics, useKitTheme } from '@dominevo/viewer-kit'
import { offeredSections } from '../media-offered.js'
import type { MediaSection } from '../media-routes.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useFootInset } from '../media-bottom-inset.js'
import { useMediaT } from '../use-media-t.js'

export const SIDE_COLUMN_WIDTH = 220
const ROW_HEIGHT = 40
const GLYPH = 18
const EDGE = 3

interface RowProps {
  readonly icon: string
  readonly label: string
  readonly testID: string
  /** Absent for a row that opens a page and is not a section. */
  readonly active?: boolean
  readonly onPress: () => void
}

function Row({ icon, label, testID, active, onPress }: RowProps): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable
      accessibilityRole={active === undefined ? 'button' : 'tab'}
      {...(active === undefined ? {} : { accessibilityState: { selected: active } })}
      accessibilityLabel={label}
      testID={testID}
      style={[styles.row, active === true ? { backgroundColor: colors.surface } : null]}
      onPress={() => {
        haptics.tap()
        onPress()
      }}
    >
      <View style={[styles.edge, active === true ? { backgroundColor: colors.primary } : null]} />
      <Icon
        name={icon}
        size={GLYPH}
        color={active === true ? colors.primary : colors.foregroundMuted}
      />
      <Text
        style={[
          styles.label,
          { color: active === true ? colors.foreground : colors.foregroundMuted },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export interface MediaSideColumnProps {
  readonly active: MediaSection
  readonly onPick: (section: MediaSection) => void
  readonly onSettings: () => void
}

export function MediaSideColumn({
  active,
  onPick,
  onSettings,
}: MediaSideColumnProps): React.JSX.Element {
  const t = useMediaT()
  const { colors } = useKitTheme()
  const foot = useFootInset(SPACING.lg)
  return (
    <View
      testID="media-side-column"
      style={[styles.column, { borderRightColor: colors.borderSubtle, paddingBottom: foot }]}
    >
      <Text style={[styles.heading, { color: colors.foreground }]} accessibilityRole="header">
        {t('media.nav.media')}
      </Text>
      {offeredSections().map((spec) => (
        <Row
          key={spec.id}
          icon={spec.icon}
          label={t(spec.labelKey)}
          testID={`media-side-${spec.id}`}
          active={spec.id === active}
          onPress={() => onPick(spec.id)}
        />
      ))}
      <View style={styles.gap} />
      <Row
        icon="settings"
        label={t('media.settings.title')}
        testID="media-side-settings"
        onPress={onSettings}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  column: {
    width: SIDE_COLUMN_WIDTH,
    paddingTop: SPACING.xl,
    paddingHorizontal: SPACING.md,
    gap: SPACING.xs,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  heading: {
    fontSize: TYPOGRAPHY.size.xl,
    fontWeight: TYPOGRAPHY.weight.bold,
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.lg,
  },
  row: {
    height: ROW_HEIGHT,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.lg,
    paddingRight: SPACING.lg,
    overflow: 'hidden',
  },
  edge: { width: EDGE, height: ROW_HEIGHT },
  label: { flex: 1, fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  gap: { flex: 1 },
})
