/**
 * ProtocolChip — the per-protocol mark of a host row and a connection row: a rounded square with a soft tint
 * (the tone's theme colour at 16% opacity) and the protocol's name in that colour at full strength. The theme
 * has no tinted-surface token, so the tint is a layer of the tone colour at low opacity. `net-chip.ts` picks the
 * tone; a host that offers nothing yet draws the monitor glyph on the muted tone.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme, type ColorTokens } from '@dominevo/viewer-kit'
import { chipLabel, chipTone, type ChipKind, type ChipTone } from './net-chip.js'
import { CONTROL, ICON, RADIUS, SPACING, TYPOGRAPHY } from './net-tokens.js'

/** The tone's own colour: the ink of the label and, at a low opacity, the tint behind it. */
function inkOf(colors: ColorTokens, tone: ChipTone): string {
  switch (tone) {
    case 'primary':
      return colors.primary
    case 'info':
      return colors.info
    case 'success':
      return colors.success
    case 'danger':
      return colors.danger
    default:
      return colors.foregroundMuted
  }
}

export function ProtocolChip({
  kind,
  failed = false,
}: {
  readonly kind: ChipKind
  readonly failed?: boolean
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const ink = inkOf(colors, chipTone(kind, failed))
  const label = chipLabel(kind)
  return (
    <View style={styles.chip} accessibilityLabel={label ?? undefined}>
      <View style={[styles.tint, { backgroundColor: ink }]} />
      {label === null ? (
        <Icon name="monitor" size={ICON.md} color={ink} />
      ) : (
        <Text style={[styles.label, { color: ink }]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </View>
  )
}

/** The tint is the tone colour at this opacity (the approved mockup's soft chip). */
const TINT_OPACITY = 0.16

const styles = StyleSheet.create({
  chip: {
    minWidth: CONTROL.md,
    height: CONTROL.md,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  tint: { ...StyleSheet.absoluteFill, opacity: TINT_OPACITY },
  label: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.bold },
})
